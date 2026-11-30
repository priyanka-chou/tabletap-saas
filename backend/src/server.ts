import 'dotenv/config';
import http from 'node:http';

import app from './app.js';
import { initSocketIO } from './socket.js';

const port = Number(process.env.PORT ?? 3001);

// Create the HTTP server around the Express app, then attach Socket.IO to the
// same server. The Express app behavior is unchanged — this only adds the
// real-time socket layer.
const server = http.createServer(app);

initSocketIO(server);

server.listen(port, () => {
  console.log(`TableTap backend listening on port ${port}`);
});
