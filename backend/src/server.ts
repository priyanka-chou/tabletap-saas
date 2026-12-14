import 'dotenv/config';
import http from 'node:http';

import app from './app.js';
import { initSocketIO } from './socket.js';
import { verifyEmailConnection } from './services/email.service.js';

const port = Number(process.env.PORT ?? 3001);

// Production fail-fast: refuse to boot with missing or placeholder secrets
// instead of starting a server whose auth silently 500s (or worse, one
// signed with a publicly known example value copied from .env.example).
// Only variable *presence* is reported — never values.
if (process.env.NODE_ENV === "production") {
  const placeholderPrefixes = ["change-me", "replace-with", "your-"];
  const secret = process.env.JWT_SECRET ?? "";
  const isPlaceholder =
    secret.length === 0 ||
    placeholderPrefixes.some((prefix) => secret.toLowerCase().startsWith(prefix));
  const missing: string[] = [];
  if (isPlaceholder) missing.push("JWT_SECRET (set a long random secret)");
  if (!process.env.DATABASE_URL) missing.push("DATABASE_URL");
  if (missing.length > 0) {
    console.error(
      `Refusing to start in production: missing or unsafe configuration: ${missing.join(", ")}.`,
    );
    process.exit(1);
  }
}

// Create the HTTP server around the Express app, then attach Socket.IO to the
// same server. The Express app behavior is unchanged — this only adds the
// real-time socket layer.
const server = http.createServer(app);

initSocketIO(server);

server.listen(port, () => {
  console.log(`TableTap backend listening on port ${port}`);
  // Non-blocking email transport check: logs only success/failure type,
  // never credentials or message content.
  void verifyEmailConnection()
    .then((ok) => {
      console.log(ok ? 'Email transport: configured' : 'Email transport: not configured (dev fallback or unset provider)');
    })
    .catch((err: unknown) => {
      const code = (err as { code?: string })?.code ?? 'VERIFY_FAILED';
      console.warn(`Email transport check failed (${code}); delivery may be unavailable.`);
    });
});
