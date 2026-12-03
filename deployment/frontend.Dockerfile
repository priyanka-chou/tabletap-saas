# ── Frontend (Vite build + nginx) ─────────────────────────────────────────
# Builds the React SPA with Vite, then serves it from nginx. nginx also
# reverse-proxies /api and the Socket.IO path to the backend container,
# so the browser only ever talks to one origin (nginx) — which keeps the
# Cookie (sameSite) rules simple.

# ── Build stage ───────────────────────────────────────────────────────────
FROM node:20-alpine AS build
WORKDIR /app

# Vite bakes these env vars into the JS bundle at build time. The defaults
# match the nginx proxy config (see frontend.nginx.conf below): the SPA
# calls /api and the Socket.IO engine at the same origin (nginx), and
# nginx forwards those to the backend container.
ARG VITE_API_URL=/api
ARG VITE_SOCKET_URL=
ENV VITE_API_URL=$VITE_API_URL
ENV VITE_SOCKET_URL=$VITE_SOCKET_URL

COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci

COPY frontend ./
RUN npm run build

# ── Runtime (nginx) ──────────────────────────────────────────────────────
FROM nginx:1.27-alpine

# nginx config: serve the SPA + proxy /api + /socket.io to the backend.
COPY deployment/frontend.nginx.conf /etc/nginx/conf.d/default.conf

# The built SPA.
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=3s --retries=5 \
  CMD wget -qO- http://localhost/ >/dev/null 2>&1 || exit 1

CMD ["nginx", "-g", "daemon off;"]
