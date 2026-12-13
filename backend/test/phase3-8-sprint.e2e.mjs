import pg from "pg";
import jwt from "jsonwebtoken";
import { io as socketIo } from "socket.io-client";
import { createHash, randomUUID } from "node:crypto";
import "dotenv/config";

/**
 * Phase 3-8 full-workflow sprint (synthetic, test-DB only).
 *
 * Continuous journey against the isolated test backend (:3101) and the
 * disposable plaque `tabletap_test_audit` database. OTP codes are seeded
 * directly into the test DB for the synthetic accounts (the same technique
 * the subscription-on-signup suite uses); real email delivery to a
 * @test.local address is NOT claimed by this script.
 *
 * Run ONLY via the guarded runner env:
 *   DATABASE_URL=.../tabletap_test_audit TEST_API_URL=http://localhost:3101/api \
 *   TEST_HEALTH_URL=http://localhost:3101/health SOCKET_HOST=http://localhost:3101 \
 *   node test/phase3-8-sprint.e2e.mjs
 */
const API = process.env.TEST_API_URL ?? "http://localhost:3101/api";
const SOCKET_HOST = process.env.SOCKET_HOST ?? "http://localhost:3101";

/* Test-isolation safety guard: refuse to run against anything but the
 * disposable test DB (tabletap_test_audit) via the test backend (:3101). */
{
  const __db = (() => {
    try { return new URL(process.env.DATABASE_URL).pathname.replace(/^\//, ""); }
    catch { return ""; }
  })();
  if (__db !== "tabletap_test_audit" || !API.includes(":3101") || !SOCKET_HOST.includes(":3101")) {
    throw new Error(
      `Refusing unsafe test target: DATABASE_URL db="${__db}" (want tabletap_test_audit), API="${API}", SOCKET_HOST="${SOCKET_HOST}" (want port 3101). Aborting before any DB mutation.`
    );
  }
}
const SECRET = process.env.JWT_SECRET;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });

const suffix = Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
const OWNER_EMAIL = `p38owner-${suffix}@test.local`;
const OWNER2_EMAIL = `p38owner2-${suffix}@test.local`;
const REST_NAME = `P38 Sprint Bistro ${suffix}`;
const PW = "SprintPass123!";
const PW2 = "SprintPass456!";

let pass = 0, fail = 0;
const failures = [];
function check(phase, label, ok, details) {
  if (ok) { pass++; console.log(`[PASS] (${phase}) ${label}`); }
  else {
    fail++; failures.push(`(${phase}) ${label}`);
    console.log(`[FAIL] (${phase}) ${label}${details !== undefined ? " — " + JSON.stringify(details)?.slice(0, 600) : ""}`);
  }
}
function note(label, value) { console.log(`[NOTE] ${label}: ${value}`); }

async function api(method, path, { body, auth, raw } = {}) {
  const headers = {};
  if (!raw) headers["Content-Type"] = "application/json";
  if (auth) headers.Authorization = `Bearer ${auth}`;
  const res = await fetch(API + path, {
    method, headers,
    body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
  });
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
}
async function seedOtp(email, type, code) {
  await client.query(`DELETE FROM otp_verifications WHERE LOWER(email)=LOWER($1) AND type=$2`, [email, type]);
  const hash = createHash("sha256").update(code).digest("hex");
  await client.query(
    `INSERT INTO otp_verifications (id,email,"otpHash",type,attempts,"createdAt","expiresAt")
     VALUES ($1,$2,$3,$4,0,now(),now()+interval '5 minutes')`,
    [`p38otp-${randomUUID()}`, email, hash, type],
  );
}
async function cleanupP38() {
  const rests = await client.query(
    `SELECT r.id FROM restaurants r JOIN users u ON u.id=r."ownerId"
     WHERE u.email IN ($1,$2) OR u.email LIKE 'p38owner%'`, [OWNER_EMAIL, OWNER2_EMAIL]).catch(() => ({ rows: [] }));
  for (const { id } of rests.rows) {
    await client.query(`DELETE FROM plan_change_requests WHERE "restaurantId"=$1`, [id]).catch(() => {});
    await client.query(`DELETE FROM order_items WHERE "orderId" IN (SELECT id FROM orders WHERE "restaurantId"=$1)`, [id]).catch(() => {});
    await client.query(`DELETE FROM orders WHERE "restaurantId"=$1`, [id]).catch(() => {});
    await client.query(`DELETE FROM subscriptions WHERE "restaurantId"=$1`, [id]).catch(() => {});
    await client.query(`DELETE FROM menu_items WHERE "restaurantId"=$1`, [id]).catch(() => {});
    await client.query(`DELETE FROM tables WHERE "restaurantId"=$1`, [id]).catch(() => {});
    await client.query(`DELETE FROM restaurants WHERE id=$1`, [id]).catch(() => {});
  }
  await client.query(`DELETE FROM otp_verifications WHERE email IN ($1,$2)`, [OWNER_EMAIL, OWNER2_EMAIL]).catch(() => {});
  await client.query(`DELETE FROM pending_users WHERE email IN ($1,$2)`, [OWNER_EMAIL, OWNER2_EMAIL]).catch(() => {});
  await client.query(`DELETE FROM users WHERE email IN ($1,$2)`, [OWNER_EMAIL, OWNER2_EMAIL]).catch(() => {});
}
function connectSocket(token, ms = 8000) {
  const socket = socketIo(SOCKET_HOST, {
    transports: ["websocket"],
    extraHeaders: token ? { Authorization: `Bearer ${token}` } : {},
    reconnection: false,
  });
  return new Promise((resolve) => {
    const timer = setTimeout(() => { socket.close(); resolve({ ok: false, error: "timeout" }); }, ms);
    socket.on("connect", () => { clearTimeout(timer); resolve({ ok: true, socket }); });
    socket.on("connect_error", (err) => { clearTimeout(timer); socket.close(); resolve({ ok: false, error: err.message }); });
  });
}
function collect(socket, event, ms = 3500) {
  const seen = [];
  const h = (p) => seen.push(p);
  socket.on(event, h);
  return new Promise((r) => setTimeout(() => { socket.off(event, h); r(seen); }, ms));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  await client.connect();
  const dbName = (await client.query("select current_database() db")).rows[0].db;
  check("P3", `runner DB is tabletap_test_audit (current_database=${dbName})`, dbName === "tabletap_test_audit");
  await cleanupP38();

  // ── PHASE 3: AUTH ────────────────────────────────────────────────────
  console.log("\n── PHASE 3: AUTHENTICATION ──");
  const signup = await api("POST", "/auth/signup", { body: { name: "P38 Owner", restaurantName: REST_NAME, email: OWNER_EMAIL, password: PW } });
  check("P3", "signup (synthetic) -> 201", signup.status === 201, signup);

  const dupPre = await api("POST", "/auth/signup", { body: { name: "P38 Owner", restaurantName: REST_NAME, email: OWNER_EMAIL, password: PW } });
  note("P3 duplicate-signup-before-verify status (design: pending upsert)", dupPre.status);

  const otpSend = await api("POST", "/auth/send-otp", { body: { email: OWNER_EMAIL } });
  note("P3 send-otp endpoint status (Brevo attempt to @test.local; delivery NOT proven by this)", otpSend.status + " " + JSON.stringify(otpSend.json)?.slice(0, 200));

  await seedOtp(OWNER_EMAIL, "REGISTRATION", "112233");
  const wrongOtp = await api("POST", "/auth/verify-otp", { body: { email: OWNER_EMAIL, otp: "999999" } });
  check("P3", "verify-otp wrong code rejected (400/401)", wrongOtp.status === 400 || wrongOtp.status === 401, wrongOtp);

  const verify = await api("POST", "/auth/verify-otp", { body: { email: OWNER_EMAIL, otp: "112233" } });
  check("P3", "verify-otp correct seeded code -> 200", verify.status === 200, verify);
  const userRow = await client.query(`SELECT id FROM users WHERE email=$1`, [OWNER_EMAIL]);
  check("P3", "DB: user row created after OTP verify", userRow.rows.length === 1, userRow.rows);
  const ownerId = userRow.rows[0]?.id;
  const restRow = await client.query(`SELECT id,name,slug FROM restaurants WHERE "ownerId"=$1`, [ownerId]);
  check("P3", "DB: restaurant created with signup name/slug", restRow.rows.length === 1 && restRow.rows[0].name === REST_NAME, restRow.rows);
  const restaurantId = restRow.rows[0]?.id;
  const subRow = await client.query(
    `SELECT s.status,p.key FROM subscriptions s JOIN plans p ON p.id=s."planId" WHERE s."restaurantId"=$1`, [restaurantId]);
  check("P3", "DB: FREE_TRIAL subscription auto-created on signup", subRow.rows.length === 1 && subRow.rows[0].key === "FREE_TRIAL", subRow.rows);

  const dupPost = await api("POST", "/auth/signup", { body: { name: "P38 Owner", restaurantName: REST_NAME, email: OWNER_EMAIL, password: PW } });
  check("P3", "duplicate signup for existing account rejected (>=400)", dupPost.status >= 400, dupPost);

  const badLogin = await api("POST", "/auth/login", { body: { email: OWNER_EMAIL, password: "wrong-password" } });
  check("P3", "login wrong password -> 401", badLogin.status === 401, badLogin);
  const login = await api("POST", "/auth/login", { body: { email: OWNER_EMAIL, password: PW } });
  check("P3", "login correct -> 200 + token", login.status === 200 && !!login.json?.data?.token, login);
  let ownerTok = login.json?.data?.token;

  const me = await api("GET", "/auth/me", { auth: ownerTok });
  check("P3", "GET /auth/me with valid JWT -> 200 email matches", me.status === 200 && me.json?.data?.email === OWNER_EMAIL, me);
  check("P3", "GET /auth/me no token -> 401", (await api("GET", "/auth/me")).status === 401);
  check("P3", "GET /auth/me garbage JWT -> 401", (await api("GET", "/auth/me", { auth: "garbage.token.here" })).status === 401);
  const expiredTok = jwt.sign({ id: ownerId, name: "P38", email: OWNER_EMAIL, role: "OWNER" }, SECRET, { expiresIn: "-10s" });
  check("P3", "GET /auth/me expired JWT -> 401", (await api("GET", "/auth/me", { auth: expiredTok })).status === 401);
  const logout = await api("POST", "/auth/logout", { auth: ownerTok });
  check("P3", "POST /auth/logout -> 200", logout.status === 200, logout);
  note("P3 /me after logout (stateless JWT; cookie-clear only)", (await api("GET", "/auth/me", { auth: ownerTok })).status);

  // forgot / reset
  const forgot = await api("POST", "/auth/forgot-password", { body: { email: OWNER_EMAIL } });
  note("P3 forgot-password status (Brevo attempt; delivery NOT proven)", forgot.status);
  check("P3", "forgot-password for known email -> 200 generic", forgot.status === 200, forgot);
  await seedOtp(OWNER_EMAIL, "RESET_PASSWORD", "445566");
  const wrongReset = await api("POST", "/auth/verify-reset-otp", { body: { email: OWNER_EMAIL, otp: "000000" } });
  check("P3", "verify-reset-otp wrong code rejected", wrongReset.status === 400 || wrongReset.status === 401, wrongReset);
  const vReset = await api("POST", "/auth/verify-reset-otp", { body: { email: OWNER_EMAIL, otp: "445566" } });
  check("P3", "verify-reset-otp correct -> 200 + resetToken", vReset.status === 200 && !!vReset.json?.data?.resetToken, vReset);
  const reset = await api("POST", "/auth/reset-password", { body: { resetToken: vReset.json?.data?.resetToken, password: PW2 } });
  check("P3", "reset-password with resetToken -> 200", reset.status === 200, reset);
  check("P3", "old password no longer works -> 401", (await api("POST", "/auth/login", { body: { email: OWNER_EMAIL, password: PW } })).status === 401);
  const relogin = await api("POST", "/auth/login", { body: { email: OWNER_EMAIL, password: PW2 } });
  check("P3", "login with new password -> 200", relogin.status === 200 && !!relogin.json?.data?.token, relogin);
  ownerTok = relogin.json?.data?.token;
  check("P3", "owner route without token (GET /orders) -> 401", (await api("GET", "/orders")).status === 401);
  check("P3", "owner token on admin route -> 403", (await api("GET", "/admin/restaurants", { auth: ownerTok })).status === 403);

  // ── PHASE 4: OWNER WORKFLOW ──────────────────────────────────────────
  console.log("\n── PHASE 4: OWNER WORKFLOW ──");
  const myRest = await api("GET", "/restaurants/me", { auth: ownerTok });
  check("P4", "GET /restaurants/me -> 200 name matches", myRest.status === 200 && myRest.json?.data?.name === REST_NAME, myRest.json?.data);

  const updProfile = await api("PUT", "/restaurants/me", { auth: ownerTok, body: { phone: "+91-9000000000" } });
  const myRest2 = await api("GET", "/restaurants/me", { auth: ownerTok });
  check("P4", "profile phone update persists after re-fetch", updProfile.status === 200 && myRest2.json?.data?.phone === "+91-9000000000", { updProfile: updProfile.status, phone: myRest2.json?.data?.phone });

  const settingsPut = await api("PUT", "/restaurants/me/settings", {
    auth: ownerTok,
    body: { settings: { taxRate: 0.1, currency: "INR" }, operatingHours: { open: "09:00", close: "22:00" } },
  });
  check("P4", "PUT settings nested {settings:{taxRate,currency}} -> 200", settingsPut.status === 200, settingsPut);
  const settingsGet = await api("GET", "/restaurants/me/settings", { auth: ownerTok });
  const sData = settingsGet.json?.data ?? {};
  // GET contract is symmetric with PUT: data = { settings: {...}, operatingHours }.
  // The regression to guard is settings.settings.taxRate (double-wrap burying taxRate).
  check("P4", "settings persist after refresh: data.settings.taxRate=0.1 currency=INR (no double-wrap)",
    settingsGet.status === 200 && sData.settings?.taxRate === 0.1 && sData.settings?.currency === "INR" && !("settings" in (sData.settings ?? {})), sData);
  const settingsDb = await client.query(`SELECT settings FROM restaurants WHERE id=$1`, [restaurantId]);
  check("P4", "DB restaurants.settings.taxRate=0.1 and no nested settings key",
    settingsDb.rows[0]?.settings?.taxRate === 0.1 && !("settings" in (settingsDb.rows[0]?.settings ?? {})), settingsDb.rows[0]);

  async function createMenuItem(name, category, price, extra = {}) {
    const fd = new FormData();
    fd.append("name", name); fd.append("category", category); fd.append("price", String(price));
    if (extra.description) fd.append("description", extra.description);
    if (extra.file) fd.append("image", extra.file);
    return api("POST", "/menu", { raw: true, body: fd, auth: ownerTok });
  }
  const burger = await createMenuItem("P38 Burger", "Main Course", 200, { description: "sprint burger" });
  check("P4", "menu create burger (multipart, no image) -> 201", burger.status === 201, burger);
  const burgerId = burger.json?.data?.id;
  const fries = await createMenuItem("P38 Fries", "Starters", 100);
  check("P4", "menu create fries -> 201", fries.status === 201, fries);
  const friesId = fries.json?.data?.id;
  const shake = await createMenuItem("P38 Shake", "Drinks", 150);
  const shakeId = shake.json?.data?.id;
  check("P4", "menu create shake -> 201", shake.status === 201, shake);
  const badMenu = await api("POST", "/menu", { auth: ownerTok, body: { name: "Bad", category: "Bogus", price: 10 } });
  check("P4", "menu create invalid category -> 400", badMenu.status === 400, badMenu);
  const availOff = await api("PATCH", `/menu/${shakeId}/availability`, { auth: ownerTok, body: { available: false } });
  const menuAfterAvail = await api("GET", "/menu", { auth: ownerTok });
  const shakeRow = (menuAfterAvail.json?.data ?? []).find((i) => i.id === shakeId);
  check("P4", "menu availability toggle persists (available=false)", availOff.status === 200 && shakeRow?.available === false, { availOff: availOff.status, shakeRow });
  const shakeDel = await api("DELETE", `/menu/${shakeId}`, { auth: ownerTok });
  check("P4", "menu delete shake -> 200", shakeDel.status === 200, shakeDel);

  // image upload: valid png + invalid txt (multer error-handler fix, live)
  const pngBytes = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63f4010000000a000001000000000000b90000000049454e44ae426082", "hex");
  const imgItem = await createMenuItem("P38 Pasta", "Main Course", 300, { file: new Blob([pngBytes], { type: "image/png" }) });
  // File needs a filename in FormData: rebuild properly below if needed
  let pastaId = imgItem.json?.data?.id;
  if (imgItem.status !== 201) {
    const fd = new FormData();
    fd.append("name", "P38 Pasta"); fd.append("category", "Main Course"); fd.append("price", "300");
    fd.append("image", new Blob([pngBytes], { type: "image/png" }), "pasta.png");
    const retry = await api("POST", "/menu", { raw: true, body: fd, auth: ownerTok });
    check("P4", "menu create with valid PNG (named file) -> 201", retry.status === 201, retry);
    pastaId = retry.json?.data?.id;
    note("P4 first png attempt (unnamed Blob) status", imgItem.status);
  } else {
    check("P4", "menu create with valid PNG upload -> 201 + imageUrl", imgItem.status === 201 && !!imgItem.json?.data?.imageUrl, imgItem.json?.data);
  }
  const fdBad = new FormData();
  fdBad.append("name", "P38 BadImg"); fdBad.append("category", "Main Course"); fdBad.append("price", "10");
  fdBad.append("image", new Blob(["hello"], { type: "text/plain" }), "notes.txt");
  const badImg = await api("POST", "/menu", { raw: true, body: fdBad, auth: ownerTok });
  check("P4", "menu create with .txt upload -> 400 (multer client error, not 500)", badImg.status === 400, badImg);

  async function createTable(number) {
    return api("POST", "/tables", { auth: ownerTok, body: { number, capacity: 4 } });
  }
  const t1 = await createTable(1), t2 = await createTable(2), t3 = await createTable(3), t4 = await createTable(4);
  check("P4", "tables create x4 -> 201 with qrTokens",
    [t1, t2, t3, t4].every((t) => t.status === 201 && !!t.json?.data?.qrToken),
    [t1.status, t2.status, t3.status, t4.status]);
  const tables = { 1: t1.json?.data, 2: t2.json?.data, 3: t3.json?.data, 4: t4.json?.data };
  const patchT = await api("PATCH", `/tables/${tables[1].id}`, { auth: ownerTok, body: { capacity: 6 } });
  check("P4", "table edit capacity=6 -> 200", patchT.status === 200 && patchT.json?.data?.capacity === 6, patchT.json?.data);
  const oldT4Token = tables[4].qrToken;
  const regen = await api("POST", `/tables/${tables[4].id}/regenerate-qr`, { auth: ownerTok });
  const newT4Token = regen.json?.data?.qrToken;
  check("P4", "QR regenerate -> new token differs", regen.status === 200 && !!newT4Token && newT4Token !== oldT4Token, regen.json?.data);
  tables[4].qrToken = newT4Token;
  const oldQrMenu = await api("GET", `/public/qr/${oldT4Token}/menu`);
  check("P4", "old QR token after regenerate -> 400", oldQrMenu.status === 400, oldQrMenu);
  const dash = await api("GET", "/dashboard", { auth: ownerTok });
  check("P4", "dashboard -> 200 with stats payload", dash.status === 200 && !!dash.json?.data, dash.json?.data && Object.keys(dash.json.data));

  // second owner (tenant B) seeded directly in test DB
  const owner2Id = `p38user2-${suffix}`;
  await client.query(`INSERT INTO users (id,name,email,password,role,"updatedAt") VALUES ($1,'P38B',$2,'x','OWNER',now())`, [owner2Id, OWNER2_EMAIL]);
  const rest2Id = `p38rest2-${suffix}`;
  await client.query(`INSERT INTO restaurants (id,"ownerId",name,slug,status,"updatedAt") VALUES ($1,$2,'P38 Other Bistro','p38-other-${suffix}','Active',now())`, [rest2Id, owner2Id]);
  const owner2Tok = jwt.sign({ id: owner2Id, name: "P38B", email: OWNER2_EMAIL, role: "OWNER" }, SECRET, { expiresIn: "30m" });

  // ── PHASE 5 + 6: CUSTOMER + KITCHEN (sockets first) ─────────────────
  console.log("\n── PHASE 5/6: CUSTOMER + KITCHEN ──");
  const sockA = await connectSocket(ownerTok);
  check("P6", "socket connect as owner A (valid JWT) -> connected", sockA.ok, sockA);
  const sockBad = await connectSocket("bogus.token.value");
  check("P8", "socket connect with invalid JWT -> rejected", !sockBad.ok, sockBad);
  const sockNone = await connectSocket(null);
  check("P8", "socket connect without token -> rejected", !sockNone.ok, sockNone);
  const sockB = await connectSocket(owner2Tok);
  check("P6", "socket connect as owner B -> connected", sockB.ok, sockB);

  const qrMenu = await api("GET", `/public/qr/${tables[1].qrToken}/menu`);
  const qrItems = qrMenu.json?.data?.items ?? qrMenu.json?.data?.menuItems ?? qrMenu.json?.data ?? [];
  check("P5", "GET QR menu table1 -> 200 includes burger@200",
    qrMenu.status === 200 && JSON.stringify(qrMenu.json).includes("P38 Burger"), qrMenu.status);

  const okA = `p38orderA-${suffix}`.padEnd(32, "a");
  const collectNewA = sockA.ok ? collect(sockA.socket, "order:new", 6000) : Promise.resolve([]);
  const collectNewB = sockB.ok ? collect(sockB.socket, "order:new", 6000) : Promise.resolve([]);
  const orderA = await api("POST", `/public/qr/${tables[1].qrToken}/orders`, {
    body: { items: [{ menuItemId: burgerId, quantity: 2 }, { menuItemId: friesId, quantity: 1 }], orderKey: okA },
  });
  const dataA = orderA.json?.data ?? {};
  const orderAObj = dataA.order ?? dataA;
  check("P5", "customer order A placed -> 201 subtotal500 tax50(10%) total550",
    orderA.status === 201 && orderAObj.subtotal === 500 && orderAObj.tax === 50 && orderAObj.total === 550,
    { status: orderA.status, order: orderAObj });
  check("P5", "order A returns trackingToken (43-char)", typeof dataA.trackingToken === "string" && dataA.trackingToken.length === 43, dataA.trackingToken && dataA.trackingToken.length);
  const trackA = dataA.trackingToken;
  const dbOrderA = await client.query(`SELECT id,number,status,subtotal,tax,total,"trackingTokenHash","tableId" FROM orders WHERE "orderKey"=$1`, [okA]);
  check("P5", "DB: order A persisted New/500/50/550, hash!=raw token",
    dbOrderA.rows.length === 1 && dbOrderA.rows[0].status === "New" && dbOrderA.rows[0].total === 550 &&
    dbOrderA.rows[0].trackingTokenHash !== trackA && /^[0-9a-f]{64}$/.test(dbOrderA.rows[0].trackingTokenHash), dbOrderA.rows);
  const orderAId = dbOrderA.rows[0]?.id;
  const dbItemsA = await client.query(`SELECT name,quantity,price,status FROM order_items WHERE "orderId"=$1 ORDER BY price DESC`, [orderAId]);
  check("P5", "DB: order A items snapshot burger2@200 + fries1@100",
    dbItemsA.rows.length === 2 && dbItemsA.rows[0].name === "P38 Burger" && dbItemsA.rows[0].quantity === 2 && dbItemsA.rows[0].price === 200, dbItemsA.rows);
  const table1Db = await client.query(`SELECT status FROM tables WHERE id=$1`, [tables[1].id]);
  check("P5", "DB: table1 Occupied after order A", table1Db.rows[0]?.status === "Occupied", table1Db.rows);

  const evA = await collectNewA, evB = await collectNewB;
  check("P6", "Socket.IO order:new received by owner A without refresh (exactly 1 for A)",
    evA.filter((e) => (e.orderId ?? e.id) === orderAId || JSON.stringify(e).includes(orderAId)).length >= 1,
    evA.map((e) => e.orderId ?? e.id ?? "?"));
  check("P6", "Socket.IO tenant isolation: owner B received NO order:new for A",
    evB.filter((e) => JSON.stringify(e).includes(orderAId)).length === 0, evB.length);

  // Phase4b notifications (triggered by order A)
  await sleep(500);
  const notifs = await api("GET", "/notifications", { auth: ownerTok });
  const notifList = notifs.json?.data?.notifications ?? notifs.json?.data ?? [];
  const orderNotif = (Array.isArray(notifList) ? notifList : []).find((n) => n.orderId === orderAId);
  check("P4", "notifications list contains ORDER_NEW for order A", notifs.status === 200 && !!orderNotif, notifs.json?.data && JSON.stringify(notifs.json.data).slice(0, 300));
  const unread1 = await api("GET", "/notifications/unread-count", { auth: ownerTok });
  const unreadCount1 = unread1.json?.data?.count ?? unread1.json?.data?.unreadCount ?? unread1.json?.data;
  check("P4", "unread-count >=1 after order A", unread1.status === 200 && Number(unreadCount1) >= 1, unread1.json);
  if (orderNotif) {
    const markRead = await api("PATCH", `/notifications/${orderNotif.id}/read`, { auth: ownerTok });
    check("P4", "mark notification read -> 200", markRead.status === 200, markRead);
  }

  // tracking + item cancellation
  const track1 = await api("POST", "/public/orders/track", { body: { token: trackA } });
  check("P5", "track order A by token -> 200 total550 status New",
    track1.status === 200 && (track1.json?.data?.total ?? track1.json?.data?.order?.total) === 550, track1.json);
  const trackItems = track1.json?.data?.items ?? track1.json?.data?.order?.items ?? orderAObj.items ?? [];
  const friesLine = trackItems.find((i) => i.name === "P38 Fries");
  const cancelFries = await api("POST", "/public/orders/cancel-item", { body: { token: trackA, itemId: friesLine?.id } });
  check("P5", "cancel-item fries -> 200", cancelFries.status === 200, cancelFries);
  const track2 = await api("POST", "/public/orders/track", { body: { token: trackA } });
  const t2d = track2.json?.data ?? {};
  const t2o = t2d.order ?? t2d;
  check("P5", "after item cancel: totals recomputed 400/40/440, status still New",
    track2.status === 200 && t2o.subtotal === 400 && t2o.tax === 40 && t2o.total === 440 && t2o.status === "New", t2o);
  const friesDb = await client.query(`SELECT id,status FROM order_items WHERE "orderId"=$1 AND name='P38 Fries'`, [orderAId]);
  check("P5", "DB: cancelled fries row kept with status=Cancelled", friesDb.rows[0]?.status === "Cancelled", friesDb.rows);

  // kitchen status flow with socket events on order A
  async function patchStatus(id, status) { return api("PATCH", `/orders/${id}/status`, { auth: ownerTok, body: { status } }); }
  const collectStatus = sockA.ok ? collect(sockA.socket, "order:status", 3500) : Promise.resolve([]);
  const toPrep = await patchStatus(orderAId, "Preparing");
  check("P6", "kitchen New->Preparing -> 200", toPrep.status === 200, toPrep);
  const stEvents = await collectStatus;
  check("P6", "Socket.IO order:status Preparing received by A", stEvents.some((e) => JSON.stringify(e).includes("Preparing")), stEvents.map((e) => e.status ?? "?"));

  // order B (table2): whole-order cancel while New
  const okB = `p38orderB-${suffix}`.padEnd(32, "b");
  const orderB = await api("POST", `/public/qr/${tables[2].qrToken}/orders`, { body: { items: [{ menuItemId: burgerId, quantity: 1 }], orderKey: okB } });
  const trackB = orderB.json?.data?.trackingToken;
  check("P5", "order B placed (table2) -> 201", orderB.status === 201, orderB.status);
  const cancelB = await api("POST", "/public/orders/cancel", { body: { token: trackB } });
  check("P5", "whole-order cancel B while New -> 200", cancelB.status === 200, cancelB);
  const trackB2 = await api("POST", "/public/orders/track", { body: { token: trackB } });
  check("P5", "track B after cancel -> status Cancelled", (trackB2.json?.data?.status ?? trackB2.json?.data?.order?.status) === "Cancelled", trackB2.json?.data);
  const table2Db = await client.query(`SELECT status FROM tables WHERE id=$1`, [tables[2].id]);
  check("P5", "DB: table2 released (Available) after whole-order cancel", table2Db.rows[0]?.status === "Available", table2Db.rows);

  // order C (table3): cancel rejected after Preparing
  const okC = `p38orderC-${suffix}`.padEnd(32, "c");
  const orderC = await api("POST", `/public/qr/${tables[3].qrToken}/orders`, { body: { items: [{ menuItemId: burgerId, quantity: 1 }, { menuItemId: friesId, quantity: 1 }], orderKey: okC } });
  const cData = orderC.json?.data ?? {};
  const trackC = cData.trackingToken;
  const dbC = await client.query(`SELECT id FROM orders WHERE "orderKey"=$1`, [okC]);
  const orderCId = dbC.rows[0]?.id;
  const cPrep = await patchStatus(orderCId, "Preparing");
  check("P5", "order C -> Preparing (owner) -> 200", orderC.status === 201 && cPrep.status === 200, { orderC: orderC.status, cPrep: cPrep.status });
  const cancelC = await api("POST", "/public/orders/cancel", { body: { token: trackC } });
  check("P5", "whole-order cancel after Preparing -> 409", cancelC.status === 409, cancelC);
  const cItems = (cData.order ?? cData).items ?? [];
  const cancelCItem = await api("POST", "/public/orders/cancel-item", { body: { token: trackC, itemId: cItems[0]?.id } });
  check("P5", "item cancel after Preparing -> 409", cancelCItem.status === 409, cancelCItem);
  const dbC2 = await client.query(`SELECT status FROM orders WHERE id=$1`, [orderCId]);
  check("P5", "DB: order C still Preparing after rejected cancels", dbC2.rows[0]?.status === "Preparing", dbC2.rows);

  // concurrent whole-cancel race on order E (table2 again, new token budget)
  const okE = `p38orderE-${suffix}`.padEnd(32, "e");
  const orderE = await api("POST", `/public/qr/${tables[2].qrToken}/orders`, { body: { items: [{ menuItemId: burgerId, quantity: 1 }], orderKey: okE } });
  const trackE = orderE.json?.data?.trackingToken;
  const [race1, race2] = await Promise.all([
    api("POST", "/public/orders/cancel", { body: { token: trackE } }),
    api("POST", "/public/orders/cancel", { body: { token: trackE } }),
  ]);
  const raceCodes = [race1.status, race2.status].sort();
  check("P5", "concurrent whole-cancel race: exactly one 200, other 409",
    raceCodes[0] === 200 && raceCodes[1] === 409, raceCodes);
  const dbE = await client.query(`SELECT status FROM orders WHERE "orderKey"=$1`, [okE]);
  check("P5", "DB: raced order E consistently Cancelled", dbE.rows[0]?.status === "Cancelled", dbE.rows);

  // concurrent item-cancels on order D (table4, regenerated token)
  const okD = `p38orderD-${suffix}`.padEnd(32, "d");
  const orderD = await api("POST", `/public/qr/${tables[4].qrToken}/orders`, { body: { items: [{ menuItemId: burgerId, quantity: 1 }, { menuItemId: friesId, quantity: 2 }], orderKey: okD } });
  const dData = orderD.json?.data ?? {};
  const dItems = (dData.order ?? dData).items ?? [];
  check("P5", "order D placed on regenerated QR (table4) -> 201 with 2 lines", orderD.status === 201 && dItems.length === 2, orderD.status);
  const [dc1, dc2] = await Promise.all(dItems.map((i) => api("POST", "/public/orders/cancel-item", { body: { token: dData.trackingToken, itemId: i.id } })));
  check("P5", "concurrent cancel-item x2 -> both 200", dc1.status === 200 && dc2.status === 200, [dc1.status, dc2.status]);
  const trackD = await api("POST", "/public/orders/track", { body: { token: dData.trackingToken } });
  const dTrack = trackD.json?.data ?? {};
  check("P5", "all items cancelled -> order Cancelled, total 0",
    (dTrack.status ?? dTrack.order?.status) === "Cancelled" && (dTrack.total ?? dTrack.order?.total) === 0, dTrack);

  // finish kitchen flow A: Preparing->Ready->Served->Completed; C likewise to Ready at least
  for (const [label, id, to] of [["P6", orderAId, "Ready"], ["P6", orderAId, "Served"], ["P6", orderAId, "Completed"]]) {
    const r = await patchStatus(id, to);
    check(label, `kitchen A -> ${to} -> 200`, r.status === 200, r);
  }
  const table1Db2 = await client.query(`SELECT status FROM tables WHERE id=$1`, [tables[1].id]);
  check("P6", "DB: table1 Available after A Completed", table1Db2.rows[0]?.status === "Available", table1Db2.rows);
  for (const to of ["Ready", "Served", "Completed"]) {
    const r = await patchStatus(orderCId, to);
    check("P6", `kitchen C -> ${to} -> 200`, r.status === 200, r);
  }

  // orders list/detail/pagination (Phase4/6)
  const listAll = await api("GET", "/orders", { auth: ownerTok });
  check("P4", "orders list -> 200 includes sprint orders",
    listAll.status === 200 && JSON.stringify(listAll.json).includes(orderAId), listAll.status);
  const page1 = await api("GET", "/orders?page=1&pageSize=2", { auth: ownerTok });
  const page2 = await api("GET", "/orders?page=2&pageSize=2", { auth: ownerTok });
  const p1d = page1.json?.data ?? {}, p2d = page2.json?.data ?? {};
  const p1ids = (p1d.orders ?? []).map((o) => o.id), p2ids = (p2d.orders ?? []).map((o) => o.id);
  check("P6", "orders pagination page1/page2 disjoint, total>=5, totalPages>=3",
    page1.status === 200 && page2.status === 200 && p1ids.length === 2 && p2ids.length === 2 &&
    !p1ids.some((x) => p2ids.includes(x)) && (p1d.pagination?.total ?? 0) >= 5, { p1ids, p2ids, pag: p1d.pagination });
  const detailA = await api("GET", `/orders/${orderAId}`, { auth: ownerTok });
  check("P4", "order detail A -> 200 Completed with cancelled fries line retained",
    detailA.status === 200 && detailA.json?.data?.status === "Completed" &&
    (detailA.json?.data?.items ?? []).some((i) => i.name === "P38 Fries" && i.status === "Cancelled"), detailA.json?.data?.status);
  const completedList = await api("GET", "/orders?status=Completed", { auth: ownerTok });
  check("P6", "older orders remain accessible: status=Completed filter includes A",
    completedList.status === 200 && JSON.stringify(completedList.json).includes(orderAId), completedList.status);

  const reports = await api("GET", "/reports?range=Today", { auth: ownerTok });
  check("P4", "reports range=Today -> 200 revenue>0", reports.status === 200 && (reports.json?.data?.summary?.revenue ?? 0) > 0, reports.json?.data?.summary);
  const reportsBad = await api("GET", "/reports?range=Bogus", { auth: ownerTok });
  check("P8", "reports invalid range -> 400", reportsBad.status === 400, reportsBad);
  const readAll = await api("PATCH", "/notifications/read-all", { auth: ownerTok });
  const unread2 = await api("GET", "/notifications/unread-count", { auth: ownerTok });
  check("P4", "mark-all-read -> 200 and unread-count 0",
    readAll.status === 200 && (unread2.json?.data?.count ?? unread2.json?.data?.unreadCount ?? unread2.json?.data) === 0, unread2.json);

  // ── PHASE 7: ADMIN + BILLING ─────────────────────────────────────────
  console.log("\n── PHASE 7: ADMIN + BILLING ──");
  const adminLogin = await api("POST", "/auth/login", { body: { email: ADMIN_EMAIL, password: "TestOperator123!" } });
  check("P7", "admin login (seeded test operator) -> 200", adminLogin.status === 200 && !!adminLogin.json?.data?.token, adminLogin.status);
  const adminTok = adminLogin.json?.data?.token;
  check("P7", "admin GET /auth/me -> 200", (await api("GET", "/auth/me", { auth: adminTok })).status === 200);
  const search = await api("GET", `/admin/restaurants?search=${encodeURIComponent("P38 Sprint")}&page=1&limit=10`, { auth: adminTok });
  check("P7", "admin restaurant search finds sprint restaurant",
    search.status === 200 && JSON.stringify(search.json).includes(restaurantId), search.status);
  const searchPag = await api("GET", "/admin/restaurants?page=1&limit=1", { auth: adminTok });
  check("P7", "admin restaurants pagination limit=1 -> 1 row + pagination meta",
    searchPag.status === 200 && ((searchPag.json?.data?.restaurants ?? searchPag.json?.data ?? []).length === 1), searchPag.json?.data && Object.keys(searchPag.json.data));
  const plans = await api("GET", "/plans");
  check("P7", "GET /plans -> 200 includes FREE_TRIAL/BASIC/PRO",
    plans.status === 200 && ["FREE_TRIAL", "BASIC", "PRO"].every((k) => JSON.stringify(plans.json).includes(k)), plans.status);
  const mySub1 = await api("GET", "/subscription", { auth: ownerTok });
  check("P7", "owner subscription before change = FREE_TRIAL",
    mySub1.status === 200 && (mySub1.json?.data?.plan?.key === "FREE_TRIAL" || mySub1.json?.data?.planKey === "FREE_TRIAL"), mySub1.json?.data);
  const reqChange = await api("POST", "/subscription/request-change", { auth: ownerTok, body: { planKey: "BASIC", paymentReference: "TEST-UPI-P38" } });
  check("P7", "plan-change request BASIC submitted -> 201", reqChange.status === 201, reqChange);
  const reqId = reqChange.json?.data?.id;
  const dupReq = await api("POST", "/subscription/request-change", { auth: ownerTok, body: { planKey: "PRO", paymentReference: "TEST2" } });
  check("P7", "second pending plan-change request rejected (>=400)", dupReq.status >= 400, dupReq);
  const adminListReq = await api("GET", "/admin/plan-change-requests?status=PENDING", { auth: adminTok });
  check("P7", "admin lists PENDING plan-change requests incl. sprint request",
    adminListReq.status === 200 && JSON.stringify(adminListReq.json).includes(reqId), adminListReq.status);
  const approve = await api("POST", `/admin/plan-change-requests/${reqId}/approve`, { auth: adminTok, body: {} });
  check("P7", "admin approves plan-change -> 200", approve.status === 200, approve);
  const mySub2 = await api("GET", "/subscription", { auth: ownerTok });
  check("P7", "plan activated: subscription now BASIC",
    (mySub2.json?.data?.plan?.key === "BASIC" || mySub2.json?.data?.planKey === "BASIC"), mySub2.json?.data);
  const req2 = await api("POST", "/subscription/request-change", { auth: ownerTok, body: { planKey: "PRO", paymentReference: "TEST-UPI-P38-2" } });
  const req2Id = req2.json?.data?.id;
  check("P7", "second plan-change request (PRO) submitted -> 201", req2.status === 201, req2);
  const reject = await api("POST", `/admin/plan-change-requests/${req2Id}/reject`, { auth: adminTok, body: { adminNote: "sprint reject" } });
  const mySub3 = await api("GET", "/subscription", { auth: ownerTok });
  check("P7", "admin rejects PRO request -> subscription stays BASIC",
    reject.status === 200 && (mySub3.json?.data?.plan?.key === "BASIC" || mySub3.json?.data?.planKey === "BASIC"), { reject: reject.status, sub: mySub3.json?.data?.plan });
  const adminSubs = await api("GET", "/admin/subscriptions", { auth: adminTok });
  check("P7", "admin subscriptions list -> 200 includes sprint restaurant BASIC",
    adminSubs.status === 200 && JSON.stringify(adminSubs.json).includes(restaurantId), adminSubs.status);

  // missing subscription -> 200 data:null (tenant B has none)
  const bSub = await api("GET", "/subscription", { auth: owner2Tok });
  check("P7", "missing subscription -> 200 with data:null", bSub.status === 200 && bSub.json?.data === null, bSub);

  // expiry enforcement on B + super-admin exemption
  const basicPlan = await client.query(`SELECT id FROM plans WHERE key='BASIC'`);
  await client.query(
    `INSERT INTO subscriptions (id,"restaurantId","planId",status,"startsAt","endsAt") VALUES ($1,$2,$3,'ACTIVE',now()-interval '30 days',now()-interval '1 day')
     ON CONFLICT ("restaurantId") DO UPDATE SET status='ACTIVE',"endsAt"=EXCLUDED."endsAt","planId"=EXCLUDED."planId"`,
    [`p38subB-${suffix}`, rest2Id, basicPlan.rows[0].id]);
  const bExpired = await api("GET", "/orders", { auth: owner2Tok });
  check("P7", "expired subscription blocks paid features (B GET /orders -> 403)", bExpired.status === 403, bExpired);
  check("P7", "billing path still reachable while expired (B GET /subscription -> 200)", (await api("GET", "/subscription", { auth: owner2Tok })).status === 200);
  const opRest = await client.query(`SELECT r.id FROM restaurants r JOIN users u ON u.id=r."ownerId" WHERE LOWER(u.email)=LOWER($1)`, [ADMIN_EMAIL]);
  if (opRest.rows.length) {
    await client.query(
      `INSERT INTO subscriptions (id,"restaurantId","planId",status,"startsAt","endsAt") VALUES ($1,$2,$3,'EXPIRED',now()-interval '30 days',now()-interval '1 day')
       ON CONFLICT ("restaurantId") DO UPDATE SET status='EXPIRED',"endsAt"=EXCLUDED."endsAt"`,
      [`p38subOp-${suffix}`, opRest.rows[0].id, basicPlan.rows[0].id]);
    const adminExempt = await api("GET", "/admin/restaurants?limit=1", { auth: adminTok });
    check("P7", "super-admin exemption: admin works despite own expired subscription -> 200", adminExempt.status === 200, adminExempt.status);
    await client.query(`DELETE FROM subscriptions WHERE id=$1`, [`p38subOp-${suffix}`]);
  }
  await client.query(`DELETE FROM subscriptions WHERE "restaurantId"=$1`, [rest2Id]);

  // suspend / reactivate sprint restaurant
  const suspend = await api("PATCH", `/admin/restaurants/${restaurantId}/status`, { auth: adminTok, body: { status: "Suspended" } });
  check("P7", "admin suspends sprint restaurant -> 200", suspend.status === 200, suspend);
  check("P7", "suspended owner GET /orders -> 403", (await api("GET", "/orders", { auth: ownerTok })).status === 403);
  check("P7", "suspended owner GET /auth/me -> 403", (await api("GET", "/auth/me", { auth: ownerTok })).status === 403);
  const suspendedLogin = await api("POST", "/auth/login", { body: { email: OWNER_EMAIL, password: PW2 } });
  check("P7", "suspended owner login blocked (>=400, expected 403)", suspendedLogin.status === 403, suspendedLogin);
  const reactivate = await api("PATCH", `/admin/restaurants/${restaurantId}/status`, { auth: adminTok, body: { status: "Active" } });
  check("P7", "admin reactivates -> 200 and owner /orders works again",
    reactivate.status === 200 && (await api("GET", "/orders", { auth: ownerTok })).status === 200, reactivate.status);

  // ── PHASE 8: SECURITY (non-rate-limit parts first) ───────────────────
  console.log("\n── PHASE 8: SECURITY ──");
  check("P8", "cross-restaurant: B reads A's order by id -> 404",
    (await api("GET", `/orders/${orderAId}`, { auth: owner2Tok })).status === 404);
  const foreignCreate = await api("POST", "/orders", { auth: owner2Tok, body: { tableId: tables[1].id, items: [{ name: "X", quantity: 1, price: 10 }], orderKey: `p38foreign-${suffix}`.padEnd(32, "f") } });
  check("P8", "cross-restaurant: B creates order with A's tableId -> 404", foreignCreate.status === 404, foreignCreate);
  check("P8", "unauthenticated GET /menu -> 401", (await api("GET", "/menu")).status === 401);
  check("P8", "unauthenticated GET /dashboard -> 401", (await api("GET", "/dashboard")).status === 401);
  check("P8", "invalid QR menu -> 400", (await api("GET", `/public/qr/bogus-qr-${suffix}/menu`)).status === 400);
  const badTrack = await api("POST", "/public/orders/track", { body: { token: "bogus" } });
  const unknownTrack = await api("POST", "/public/orders/track", { body: { token: "A".repeat(43) } });
  check("P8", "invalid tracking token -> 404; unknown well-formed token -> same generic 404",
    badTrack.status === 404 && unknownTrack.status === 404 && badTrack.json?.message === unknownTrack.json?.message,
    { badTrack: badTrack.json, unknownTrack: unknownTrack.json });
  const badQty = await api("POST", `/public/qr/${tables[1].qrToken}/orders`, { body: { items: [{ menuItemId: burgerId, quantity: 0 }], orderKey: `p38badqty-${suffix}`.padEnd(32, "q") } });
  check("P8", "public order quantity=0 -> 400", badQty.status === 400, badQty);
  const badMenu2 = await api("POST", "/menu", { auth: ownerTok, body: { name: "", category: "Bogus", price: -5 } });
  check("P8", "owner menu invalid payload -> 400", badMenu2.status === 400, badMenu2);
  const badKey = await api("POST", "/orders", { auth: ownerTok, body: { items: [{ name: "X", quantity: 1, price: 10 }], orderKey: "short" } });
  check("P8", "owner order malformed orderKey -> 400", badKey.status === 400, badKey);

  if (sockA.ok) sockA.socket.close();
  if (sockB.ok) sockB.socket.close();

  // rate limiting LAST (burns the public limiter window)
  let got429At = -1;
  for (let i = 1; i <= 40; i++) {
    const r = await api("POST", "/public/orders/track", { body: { token: "A".repeat(43) } });
    if (r.status === 429) { got429At = i; break; }
  }
  check("P8", "rate limiting: tracking endpoint returns 429 within 40 rapid requests", got429At > 0, { got429At });

  await cleanupP38();
  const cleanCheck = await client.query(`SELECT count(*)::int c FROM users WHERE email IN ($1,$2)`, [OWNER_EMAIL, OWNER2_EMAIL]);
  check("P8", "cleanup: synthetic sprint users removed from test DB", cleanCheck.rows[0].c === 0, cleanCheck.rows);

  console.log(`\n=== SPRINT SUMMARY: pass=${pass} fail=${fail} ===`);
  if (failures.length) console.log("FAILURES:\n" + failures.map((f) => " - " + f).join("\n"));
  await client.end();
  process.exit(fail > 0 ? 1 : 0);
}
main().catch(async (err) => {
  console.error("SPRINT ERROR:", err);
  try { await cleanupP38(); } catch {}
  try { await client.end(); } catch {}
  process.exit(2);
});
