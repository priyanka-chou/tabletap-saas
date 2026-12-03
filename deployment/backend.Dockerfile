# ── Backend (multi-stage build) ───────────────────────────────────────────
# Builds the TypeScript backend, then runs the compiled dist/ with a slim
# image. Prisma's generated client lives in src/generated/prisma, so we
# copy the whole src/ tree into the runtime image and build from there —
# no need to ship node_modules.

FROM node:20-alpine AS build
WORKDIR /app

# Install build tools required by Prisma's native engine (the @prisma/
# engine binary is a prebuilt .node file, so no full toolchain needed at
# runtime — but the build step benefits from glibc compatibility via the
# alpine + libc6-compat packages).
RUN apk add --no-cache libc6-compat

# Copy the package manifests first so npm install is cached across builds
# where the source changes but dependencies don't.
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm i prisma @prisma/client tsx typescript --no-save

COPY backend/tsconfig.json ./
COPY backend/prisma ./prisma
COPY backend/src ./src

# Generate the Prisma client into src/generated/prisma (matches the
# generator output configured in prisma/schema.prisma).
RUN npx prisma generate

# Compile to dist/.
RUN npm run build

# ── Runtime ──────────────────────────────────────────────────────────────
FROM node:20-alpine
WORKDIR /app

RUN apk add --no-cache libc6-compat

COPY backend/package.json ./
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist
COPY backend/prisma ./prisma
# The uploads folder is a mounted volume; create it so the app can write
# to it on first boot.
RUN mkdir -p /app/uploads

ENV NODE_ENV=production

EXPOSE 3001

# Health check so `docker compose` can gate startup on the API being up.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://localhost:3001/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/server.js"]
