import 'dotenv/config';
import http from 'node:http';

import app from './app.js';
import { initSocketIO } from './socket.js';
import { verifyEmailConnection } from './services/email.service.js';

const port = Number(process.env.PORT ?? 3001);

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
