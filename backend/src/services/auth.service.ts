import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import {
  OtpType as OtpTypeEnum,
  PlanKey,
} from "../generated/prisma/client.js";
import type { OtpType, User } from "../generated/prisma/client.js";
import { prisma } from "../config/prisma.js";
import { authRepository } from "../repositories/auth.repository.js";
import { restaurantRepository } from "../repositories/restaurant.repository.js";
import {
  sendOtpEmail,
  sendPasswordResetOtpEmail,
} from "./email.service.js";
import { generateOtp } from "../utils/generateOtp.js";
import { generateToken, getAuthCookieOptions } from "../utils/generateToken.js";
import { AppError } from "../error/AppError.js";
import { disconnectUserSockets } from "../socket.js";
import { MENU_CATEGORIES } from "../validations/menu.validation.js";
import { staffRepository } from "../repositories/staff.repository.js";
import { mapStaffRole, type StaffRoleKey } from "../types/auth-user.js";

/**
 * Minimal structural type for the Prisma client passed to an interactive
 * `$transaction` callback. The concrete client's model delegates carry the
 * same generics, so the omitted connection-lifecycle methods are harmless
 * here (a transaction handle simply doesn't expose them).
 */
type PrismaTransactionClient = Omit<
  typeof prisma,
  "$connect" | "$disconnect" | "$extends" | "$on" | "$use"
>;

// ─── Public types ──────────────────────────────────────────────────────────

export interface RegisterUserInput {
  name: string;
  restaurantName: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

/**
 * Public user shape returned to callers.
 * Excludes `password` so the secret never leaves the service.
 */
export type PublicUser = Omit<User, "password">;

export interface LoginResult {
  token: string;
  user: PublicUser;
}

export interface ForgotPasswordPayload {
  email: string;
}

export interface VerifyResetOtpPayload {
  email: string;
  otp: string;
}

export interface VerifyResetOtpResult {
  resetToken: string;
}

export interface ResetPasswordPayload {
  resetToken: string;
  password: string;
}

// ─── Constants ─────────────────────────────────────────────────────────────

/** How long an OTP code stays valid before it expires. */
const OTP_EXPIRY_MINUTES = 5;
/** Minimum seconds between two OTP sends for the same email + type. */
const OTP_RESEND_COOLDOWN_SECONDS = 30;
/** How many consecutive failed verifications are allowed before the code is discarded. */
const OTP_MAX_ATTEMPTS = 5;

/**
 * Hash an OTP code before persisting it.
 *
 * The raw 6-digit code is never stored in the database — only a SHA-256
 * hex digest (64 chars). On verification the incoming code is hashed the
 * same way and compared against the stored digest.
 */
function hashOtp(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

// ─── Registration ──────────────────────────────────────────────────────────

/**
 * Sign up a new user.
 *
 * 1. Look up the email in the verified User table. If it exists → 409
 *    ("Email already registered").
 * 2. Hash the password with bcrypt (cost 10).
 * 3. Upsert a PendingUser row keyed on email: create if new, otherwise
 *    refresh name/password/restaurantName. This means "signed up before,
 *    never verified, signing up again" is handled for free — the staging
 *    row is simply updated with the latest credentials.
 *
 * The email is trimmed + lower-cased before any DB work. The OTP is not
 * sent here; that is a separate /auth/send-otp concern. The service
 * returns null per the API contract (signup emits no OTP payload).
 *
 * @throws AppError (409) if the email is already a verified user.
 */
export async function registerUser(input: RegisterUserInput): Promise<null> {
  // 1. Normalise the email: trim + lowercase so "User@X.com" and
  //    "user@x.com " map to the same row.
  const email = input.email.trim().toLowerCase();

  // 1b. The configured Super Admin email is reserved: the public signup
  //     flow must never create (or stage) an account for it, otherwise an
  //     attacker could self-grant super-admin access via requireSuperAdmin
  //     (which trusts the JWT email claim against ADMIN_EMAIL). Compare
  //     case-insensitively after normalization and refuse with a generic
  //     message that does not reveal whether any other email is registered.
  const adminEmail = process.env.ADMIN_EMAIL;
  if (
    typeof adminEmail === "string" &&
    adminEmail.trim().toLowerCase() === email
  ) {
    throw new AppError("Registration is not allowed for this email address", 403);
  }

  // 2. Conflict check — a verified account already exists for this email.
  const existing = await authRepository.findUserByEmail(email);
  if (existing) {
    throw new AppError("Email already registered", 409);
  }

  // 3. Hash the plain password so it is never stored in cleartext.
  const passwordHash = await bcrypt.hash(input.password, 10);

  // 4. Upsert the pending staging row (refreshes credentials on re-signup).
  await authRepository.upsertPendingUser(email, {
    name: input.name,
    password: passwordHash,
    restaurantName: input.restaurantName,
  });

  return null;
}

/**
 * Serialize all OTP operations for one (email, type) pair on a Postgres
 * advisory lock (same pattern as per-restaurant order numbering).
 *
 * Why: OTP issue/verify used to be read-compare-write across separate
 * queries. Concurrent requests could therefore (a) both pass the resend
 * cooldown check and each issue a code, (b) both compare against the same
 * stale `attempts` value so the 5-attempt lockout fired late or never,
 * and (c) both redeem the same correct code. Taking the advisory lock
 * inside the transaction makes cooldown-check + purge + create and
 * verify + attempt-count + consume each atomic per (email, type), while
 * different emails/types proceed fully in parallel.
 */
async function withOtpLock<T>(
  email: string,
  type: OtpType,
  fn: (tx: PrismaTransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"otp:" + email + ":" + type}))`;
    return fn(tx);
  });
}

/**
 * Issue a fresh OTP for (email, type): enforce the resend cooldown, purge
 * any previous codes, and persist the new hashed code — atomically under
 * the per-(email,type) advisory lock, so concurrent resends cannot both
 * pass the cooldown. Returns the plain code for the caller to deliver
 * (delivery happens after the transaction commits, as before).
 *
 * @throws AppError (429) if the latest code is younger than the cooldown.
 */
async function issueOtp(email: string, type: OtpType): Promise<string> {
  const code = generateOtp();
  const outcome = await withOtpLock(email, type, async (tx) => {
    const latest = await tx.otpVerification.findFirst({
      where: { email, type },
      orderBy: { createdAt: "desc" },
    });
    if (latest) {
      const secondsAgo = (Date.now() - latest.createdAt.getTime()) / 1000;
      if (secondsAgo < OTP_RESEND_COOLDOWN_SECONDS) {
        return { issued: false as const, waitSeconds: Math.ceil(OTP_RESEND_COOLDOWN_SECONDS - secondsAgo) };
      }
    }
    // Purge previous codes for this email + type so only the latest is valid.
    await tx.otpVerification.deleteMany({ where: { email, type } });
    await tx.otpVerification.create({
      data: {
        email,
        otpHash: hashOtp(code),
        type,
        expiresAt: new Date(Date.now() + OTP_EXPIRY_MINUTES * 60_000),
      },
    });
    return { issued: true as const, waitSeconds: 0 };
  });
  if (!outcome.issued) {
    throw new AppError(
      `Please wait ${outcome.waitSeconds}s before requesting a new OTP.`,
      429,
    );
  }
  return code;
}

// ─── OTP — create (registration resend) ───────────────────────────────────

/**
 * Create a REGISTRATION OTP for the given email.
 *
 * Steps:
 * 1. Atomically (per-email lock): cooldown check, purge previous codes,
 *    persist the new SHA-256-hashed code with a 5-minute expiry.
 * 2. Send the plain code to the recipient via the email service.
 *
 * The generated code is never returned to the caller — it is only ever
 * delivered by the email service.
 *
 * @throws AppError (429) if the cooldown has not elapsed.
 */
export async function createSignupOtp(email: string): Promise<void> {
  const normalised = email.trim().toLowerCase();
  const code = await issueOtp(normalised, OtpTypeEnum.REGISTRATION);
  // Notify the recipient. Errors propagate to the caller (the persisted
  // code remains, exactly as before this refactor).
  await sendOtpEmail(normalised, code);
}

// ─── OTP — verify (registration) ──────────────────────────────────────────

/**
 * Verify a REGISTRATION OTP code and promote the pending user into a real
 * account on success.
 *
 * Steps:
 * 1. Look up the most recent REGISTRATION OTP for this email + type.
 * 2. If not found → "Invalid OTP" (400).
 * 3. If expired (older than 5 minutes) → "OTP Expired" (400).
 * 4. Hash the incoming code and compare against the stored digest.
 *    - On mismatch: increment the row's attempts counter; once the counter
 *      reaches OTP_MAX_ATTEMPTS, delete the row and throw 429
 *      ("Too many attempts, request a new OTP").
 * 5. On match: load the PendingUser (404 if absent), then atomically
 *    create the User, its Restaurant (with a unique slug), and a Free
 *    Trial Subscription, and delete the PendingUser + OTP.
 *
 * @throws AppError (400) if the OTP is not found, expired, or does not match.
 * @throws AppError (429) after OTP_MAX_ATTEMPTS failed attempts.
 * @throws AppError (404) if no pending row exists for the email.
 */
export async function verifyOtp(email: string, otp: string): Promise<void> {
  const normalised = email.trim().toLowerCase();

  // The whole check-consume-promote sequence runs under the per-(email,
  // type) advisory lock in ONE transaction: concurrent verifications
  // serialize, so a correct code can be redeemed exactly once (the loser
  // observes the OTP row already deleted and gets "Invalid OTP"), and
  // failed attempts are counted against the locked row — the lockout
  // decision can no longer be made from a stale attempts value. Outcomes
  // are returned (not thrown) inside the transaction so attempt-count
  // updates and lockout deletions commit before the caller throws.
  const outcome = await withOtpLock(
    normalised,
    OtpTypeEnum.REGISTRATION,
    async (tx) => {
      // 1. Look up the most recent REGISTRATION OTP for this email + type.
      const stored = await tx.otpVerification.findFirst({
        where: { email: normalised, type: OtpTypeEnum.REGISTRATION },
        orderBy: { createdAt: "desc" },
      });
      if (!stored) return { kind: "invalid" as const };

      // 2. Check expiry (an expired row is left in place, as before).
      if (stored.expiresAt.getTime() < Date.now()) {
        return { kind: "expired" as const };
      }

      // 3. Hash the incoming code and compare against the stored digest.
      if (stored.otpHash !== hashOtp(otp)) {
        // 4. Record the failed attempt against the locked row; discard
        //    the code once the limit is reached.
        const attempts = stored.attempts + 1;
        if (attempts >= OTP_MAX_ATTEMPTS) {
          await tx.otpVerification.delete({ where: { id: stored.id } });
          return { kind: "locked" as const };
        }
        await tx.otpVerification.update({
          where: { id: stored.id },
          data: { attempts },
        });
        return { kind: "invalid" as const };
      }

      // 5. Match found — load the pending row (404 if it no longer exists).
      const pending = await tx.pendingUser.findUnique({
        where: { email: normalised },
      });
      if (!pending) return { kind: "no-pending" as const };

      // 6. Promote atomically with consumption: create user + restaurant
      //    + free-trial subscription, then delete pending + otp rows — all
      //    in this same locked transaction, so no concurrent request can
      //    redeem the same code a second time.
      const trialDays = parseTrialDays();
      const now = new Date();
      const endsAt = new Date(now.getTime() + trialDays * 24 * 60 * 60 * 1000);

      const user = await tx.user.create({
        data: {
          name: pending.name,
          email: pending.email,
          password: pending.password,
          role: "OWNER",
        },
      });

      const slug = await buildUniqueSlug(pending.restaurantName, tx);
      const restaurant = await tx.restaurant.create({
        data: {
          ownerId: user.id,
          name: pending.restaurantName,
          slug,
        },
      });

      const plan = await tx.plan.findFirst({
        where: { key: PlanKey.FREE_TRIAL },
      });
      if (!plan) {
        // Thrown inside the transaction → rollback; the OTP is not
        // consumed by a misconfigured server (same as before).
        throw new AppError(
          "FREE_TRIAL plan is not configured — seed the database before onboarding restaurants.",
          500,
        );
      }
      await tx.subscription.create({
        data: {
          restaurantId: restaurant.id,
          planId: plan.id,
          status: "TRIALING",
          startsAt: now,
          endsAt,
        },
      });

      // Phase 19: seed the four legacy default categories so a brand-new
      // restaurant starts with the familiar menu structure (owners can
      // rename/reorder/deactivate freely afterwards).
      await tx.menuCategory.createMany({
        data: MENU_CATEGORIES.map((name, i) => ({
          restaurantId: restaurant.id,
          name,
          sortOrder: i,
          active: true,
        })),
      });

      await tx.pendingUser.delete({ where: { id: pending.id } });
      await tx.otpVerification.delete({ where: { id: stored.id } });
      return { kind: "ok" as const };
    },
  );

  switch (outcome.kind) {
    case "ok":
      return;
    case "expired":
      throw new AppError("OTP Expired", 400);
    case "locked":
      throw new AppError("Too many attempts, request a new OTP", 429);
    case "no-pending":
      throw new AppError("Pending user not found", 404);
    default:
      throw new AppError("Invalid OTP", 400);
  }
}

/**
 * Build a slug from a restaurant name, ensuring uniqueness by appending
 * a numeric suffix on collision.
 */
async function buildUniqueSlug(
  name: string,
  tx: PrismaTransactionClient,
): Promise<string> {
  const base = slugify(name);
  const slug = base || "restaurant";

  const clash = await tx.restaurant.findFirst({ where: { slug } });
  if (!clash) return slug;

  // Collision: append -2, -3, ... until a free slug is found.
  let i = 2;
  for (;;) {
    const candidate = `${slug}-${i}`;
    const stillTaken = await tx.restaurant.findFirst({
      where: { slug: candidate },
    });
    if (!stillTaken) return candidate;
    i += 1;
  }
}

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Parse the trial length in days. Defaults to 14 when TRIAL_DAYS is unset
 * or not a positive integer.
 */
function parseTrialDays(): number {
  const raw = process.env.TRIAL_DAYS;
  if (!raw) return 14;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 14;
}

// ─── Login ─────────────────────────────────────────────────────────────────

/**
 * Authenticates a user by email + password.
 *
 * 1. Looks up the user by email.
 * 2. Compares the plain password against the stored bcrypt hash.
 * 3. Throws a single generic 401 AppError if either the user does not
 *    exist or the password does not match, so the API never reveals
 *    whether the email is registered.
 * 4. Signs a JWT containing { id, name, email, role } with a 1-day expiry.
 * 5. Returns the token and the user record with `password` stripped.
 */
export async function loginUser(input: LoginPayload): Promise<LoginResult> {
  const { password } = input;
  const email = input.email.trim().toLowerCase();

  // 1. Find the user. If the email is unknown, fail with the same
  //    generic message as a wrong password to avoid user enumeration.
  const user = await authRepository.findUserByEmail(email);
  if (!user) {
    throw new AppError("Invalid email or password", 401);
  }

  // 2. Compare the plain password with the stored bcrypt hash.
  const passwordMatches = await bcrypt.compare(password, user.password);
  if (!passwordMatches) {
    throw new AppError("Invalid email or password", 401);
  }

  // 2b. Suspended-restaurant gate. A super admin can suspend a restaurant
  //     from the admin panel; suspended owners may not log in. The check
  //     runs only when a restaurant exists for this user (a new account
  //     mid-signup has none yet, so it skips cleanly).
  //
  // The configured super admin is never locked out by their own
  // restaurant's suspension — they must remain able to log in and use the
  // admin panel (including re-enabling a suspended restaurant).
  const isSuperAdmin =
    typeof process.env.ADMIN_EMAIL === "string" &&
    email === process.env.ADMIN_EMAIL.trim().toLowerCase();

  const restaurant = await restaurantRepository.findRestaurantByOwnerId(user.id);
  if (!isSuperAdmin && restaurant && restaurant.status !== "Active") {
    // 403 (not 401): the credentials are correct, but the account has
    // been suspended by the platform operator. The generic 401 message
    // used above would mislead the user into thinking the password was
    // wrong; a 403 with a clear "suspended" message tells them exactly
    // what to do (contact the operator).
    throw new AppError(
      "Your account has been suspended by the administrator.",
      403,
    );
  }

  // 3. Sign the JWT — payload carries the claims needed downstream, plus
  //    the session-revocation version (`tv`, Phase 16): verification
  //    compares it with users.tokenVersion, so bumping that column
  //    (password reset, logout) revokes this token immediately.
  const token = generateToken(
    {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      tv: user.tokenVersion,
    },
    "1d",
  );

  // 4. Strip the hash before returning.
  const { password: _omit, ...publicUser } = user;

  return { token, user: publicUser };
}

// ─── Staff login (Phase 17) ─────────────────────────────────────────────────

export interface StaffLoginResult {
  token: string;
  staff: {
    id: string;
    name: string;
    email: string;
    kind: "staff";
    staffRole: StaffRoleKey;
    restaurantId: string;
  };
}

/**
 * Authenticate a staff member against their restaurant-scoped record.
 *
 * The restaurant is resolved from the slug (public identifier, not a
 * secret), then the staff row by (restaurantId, email) — staff emails
 * are unique per restaurant, so the same email may legitimately exist
 * in several restaurants with different passwords. Every credential
 * failure (unknown slug, unknown email, inactive staff, no password set,
 * wrong password) returns the SAME generic 401 so callers cannot probe
 * which factor failed. Suspension mirrors owner login (403).
 *
 * The issued JWT carries the explicit `kind: "staff"` claim plus
 * staffRole/restaurantId/tv; `authenticate` re-resolves all of it from
 * the DB row on every request and never trusts the claims for tenancy.
 */
export async function loginStaff(input: {
  restaurantSlug: string;
  email: string;
  password: string;
}): Promise<StaffLoginResult> {
  const invalidCredentials = () =>
    new AppError("Invalid email or password", 401);

  const restaurant = await restaurantRepository.findRestaurantBySlug(
    input.restaurantSlug.trim(),
  );
  if (!restaurant) throw invalidCredentials();

  const staff = await staffRepository.findStaffByRestaurantAndEmail(
    restaurant.id,
    input.email.trim().toLowerCase(),
  );
  if (!staff || staff.status !== "Active" || !staff.passwordHash) {
    throw invalidCredentials();
  }
  const passwordMatches = await bcrypt.compare(input.password, staff.passwordHash);
  if (!passwordMatches) throw invalidCredentials();

  if (restaurant.status !== "Active") {
    throw new AppError(
      "Your account has been suspended by the administrator.",
      403,
    );
  }

  const staffRole = mapStaffRole(staff.role);
  const token = generateToken(
    {
      id: staff.id,
      name: staff.name,
      email: staff.email,
      kind: "staff",
      staffRole,
      restaurantId: staff.restaurantId,
      tv: staff.tokenVersion,
      role: "STAFF",
    },
    "1d",
  );

  return {
    token,
    staff: {
      id: staff.id,
      name: staff.name,
      email: staff.email,
      kind: "staff",
      staffRole,
      restaurantId: staff.restaurantId,
    },
  };
}

/**
 * Revoke ALL sessions for a staff member (staff logout, Phase 17):
 * bump the staff tokenVersion and sever live sockets, mirroring the
 * owner-path `revokeAllSessions`.
 */
export async function revokeStaffSessions(staffId: string): Promise<void> {
  await prisma.staff.update({
    where: { id: staffId },
    data: { tokenVersion: { increment: 1 } },
  });
  disconnectUserSockets(staffId);
}

/**
 * The cookie options for the login token. Exported so the controller can
 * set / clear the cookie with identical parameters.
 */
export function loginCookieOptions() {
  return getAuthCookieOptions();
}

// ─── Get current user ──────────────────────────────────────────────────────

/**
 * Returns the authenticated user's record by id, excluding the password
 * hash.
 *
 * @param userId  the id embedded in the verified JWT (req.user.id)
 * @throws AppError (401) if no user row exists for the given id.
 */
export async function getCurrentUser(userId: string): Promise<PublicUser> {
  const user = await authRepository.findUserById(userId);

  if (!user) {
    throw new AppError("User not found", 401);
  }

  const { password: _omit, ...publicUser } = user;
  return publicUser;
}

// ─── Forgot password ───────────────────────────────────────────────────────

/**
 * Initiate a password-reset flow for the given email.
 *
 * Steps:
 * 1. Look up the user. If the email is unknown, return silently so the
 *    API never reveals whether the address is registered (the controller
 *    always sends the same generic success envelope).
 * 2. Cooldown check — refuse if the latest RESET_PASSWORD code is younger
 *    than 30 s.
 * 3. Delete any existing RESET_PASSWORD OTPs for this email.
 * 4. Generate a fresh secure 6-digit code and persist its hash with a
 *    5-minute expiry.
 * 5. Send the code to the recipient via the email service.
 *
 * The OTP is never returned in the API response.
 */
export async function forgotPassword(input: ForgotPasswordPayload): Promise<void> {
  const email = input.email.trim().toLowerCase();

  // 1. If the email does not exist, exit early — no error is thrown so
  //    the client cannot enumerate registered addresses.
  const user = await authRepository.findUserByEmail(email);
  if (!user) {
    return;
  }

  // 2. Atomically (per-email lock): cooldown gate, purge previous
  //    RESET_PASSWORD OTPs, persist the new hashed code (5-min expiry).
  //    Concurrent forgot-password requests cannot both pass the cooldown.
  const code = await issueOtp(email, OtpTypeEnum.RESET_PASSWORD);

  // 3. Notify the recipient. Errors propagate to the caller.
  await sendPasswordResetOtpEmail(email, code);
}

// ─── Verify reset OTP ──────────────────────────────────────────────────────

/**
 * Verify a RESET_PASSWORD OTP code and, on success, mint a short-lived
 * reset token that the client uses to actually change the password.
 *
 * The reset token is a JWT with `purpose: "password-reset"` and a 10-minute
 * expiry. It is distinguished from a normal login token by the `purpose`
 * claim; resetPassword enforces this check before accepting it.
 *
 * @throws AppError (400) if the OTP is not found, expired, or does not match.
 * @throws AppError (429) after OTP_MAX_ATTEMPTS failed attempts.
 */
export async function verifyResetOtp(
  input: VerifyResetOtpPayload,
): Promise<VerifyResetOtpResult> {
  const { otp } = input;
  const email = input.email.trim().toLowerCase();

  // Same locked-transaction pattern as verifyOtp: concurrent submissions
  // serialize on the per-(email,type) advisory lock, so attempts are
  // counted against the locked row (lockout cannot be bypassed with a
  // burst) and a correct code is consumed exactly once — the loser of a
  // concurrent pair observes the OTP already deleted and gets
  // "Invalid OTP" instead of a second reset token.
  const outcome = await withOtpLock(
    email,
    OtpTypeEnum.RESET_PASSWORD,
    async (tx) => {
      // 1. Look up the most recent RESET_PASSWORD OTP for this email.
      const stored = await tx.otpVerification.findFirst({
        where: { email, type: OtpTypeEnum.RESET_PASSWORD },
        orderBy: { createdAt: "desc" },
      });
      if (!stored) return { kind: "invalid" as const, userId: null, userEmail: null };

      // 2. Check expiry.
      if (stored.expiresAt.getTime() < Date.now()) {
        return { kind: "expired" as const, userId: null, userEmail: null };
      }

      // 3. Hash the incoming code and compare against the stored digest.
      if (stored.otpHash !== hashOtp(otp)) {
        const attempts = stored.attempts + 1;
        if (attempts >= OTP_MAX_ATTEMPTS) {
          await tx.otpVerification.delete({ where: { id: stored.id } });
          return { kind: "locked" as const, userId: null, userEmail: null };
        }
        await tx.otpVerification.update({
          where: { id: stored.id },
          data: { attempts },
        });
        return { kind: "invalid" as const, userId: null, userEmail: null };
      }

      // 4. Confirm the user still exists (the OTP can outlive a deleted
      //    account). The OTP is only consumed when the user exists.
      const user = await tx.user.findUnique({ where: { email } });
      if (!user) {
        return { kind: "no-user" as const, userId: null, userEmail: null };
      }

      // 5. Invalidate the used OTP inside the same locked transaction.
      await tx.otpVerification.delete({ where: { id: stored.id } });
      return { kind: "ok" as const, userId: user.id, userEmail: user.email };
    },
  );

  switch (outcome.kind) {
    case "expired":
      throw new AppError("OTP Expired", 400);
    case "locked":
      throw new AppError("Too many attempts, request a new OTP", 429);
    case "no-user":
      throw new AppError("User not found", 404);
    case "invalid":
      throw new AppError("Invalid OTP", 400);
    case "ok":
      break;
  }

  // 6. Mint a short-lived reset JWT. The `purpose` claim prevents a
  //    normal login token from being used as a reset token.
  const resetToken = generateToken(
    {
      id: outcome.userId,
      email: outcome.userEmail,
      purpose: "password-reset",
    },
    "10m",
  );

  return { resetToken };
}

// ─── Reset password ────────────────────────────────────────────────────────

/**
 * Complete the password-reset flow by storing the new hash.
 *
 * The reset token's signature, expiry, and `purpose` claim are verified by
 * the resetTokenMiddleware before this runs; this function is responsible
 * for hashing + persisting the new password for the token's user.
 *
 * Single-use: the caller passes the reset token; a consumed record in
 * the dedicated `used_reset_tokens` table rejects replays. That table is
 * never purged by the forgot-password OTP cleanup, so a used token stays
 * unusable even after later reset flows.
 *
 * @throws AppError (401) if no user row exists for the token's id, or if
 *         the token was already used.
 */
export async function resetPassword(
  userId: string,
  password: string,
  resetToken?: string,
): Promise<void> {
  // 1. Confirm the user still exists.
  const user = await authRepository.findUserById(userId);
  if (!user) {
    throw new AppError("Invalid reset token", 401);
  }

  const tokenHash = resetToken ? hashOtp(resetToken) : null;
  const passwordHash = await bcrypt.hash(password, 10);

  // 2. Update the password and record the consumed token atomically; the
  //    unique tokenHash constraint backstops concurrent replays (P2002).
  try {
    await prisma.$transaction(async (tx) => {
      if (tokenHash) {
        const used = await tx.usedResetToken.findUnique({
          where: { tokenHash },
        });
        if (used) {
          throw new AppError("Reset token has already been used", 401);
        }
      }
      // Password change AND session revocation in the same transaction:
      // bumping tokenVersion invalidates every previously issued user JWT
      // (Phase 16), so a reset forced by compromise also kills the
      // attacker's copied tokens, not just the password.
      await tx.user.update({
        where: { id: user.id },
        data: { password: passwordHash, tokenVersion: { increment: 1 } },
      });
      if (tokenHash) {
        const decoded = jwt.decode(resetToken as string) as jwt.JwtPayload | null;
        const expiresAt = decoded?.exp
          ? new Date(decoded.exp * 1000)
          : new Date(Date.now() + 10 * 60_000);
        await tx.usedResetToken.create({
          data: { tokenHash, userId: user.id, email: user.email, expiresAt },
        });
      }
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      throw new AppError("Reset token has already been used", 401);
    }
    throw err;
  }

  // Sever any live Socket.IO connections for this user (Phase 16): their
  // tokens are revoked as of the commit above, and reconnect attempts
  // will fail the handshake version check.
  disconnectUserSockets(user.id);
}

/**
 * Revoke ALL sessions for a user (logout semantics, Phase 16): bump the
 * token version so every previously issued JWT — all devices/browsers,
 * plus any copied Bearer token — fails verification immediately, and
 * disconnect the user's live sockets. Used by POST /auth/logout, which
 * now runs behind `authenticate` so the bump is tied to a verified token.
 */
export async function revokeAllSessions(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 } },
  });
  disconnectUserSockets(userId);
}

/**
 * Returns the authenticated user together with their restaurant and current
 * subscription/plan (password excluded). Used by GET /auth/me.
 *
 * `restaurantName` and `isVerified` are added so the shape matches the
 * frontend's AuthUser type (a User row only exists after OTP verification,
 * so isVerified is always true).
 *
 * @throws AppError (401) if no user row exists for the given id.
 */
/**
 * GET /auth/me payload: the safe user record (spread so the frontend's
 * AuthUser fields — id, name, email, role, createdAt — are all present),
 * plus the restaurantName/isVerified the frontend expects, and the
 * restaurant + current subscription/plan so the UI can hydrate in one call.
 */
export async function getCurrentUserFull(userId: string) {
  const user = await authRepository.findUserWithRestaurant(userId);

  if (!user) {
    throw new AppError("User not found", 401);
  }

  const { password: _omit, restaurant, ...userWithoutSecrets } = user;
  const subscription = restaurant?.subscription ?? null;

  return {
    ...userWithoutSecrets,
    restaurantName: restaurant?.name ?? "",
    isVerified: true,
    restaurant,
    subscription,
  };
}