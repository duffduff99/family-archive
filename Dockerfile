#
# Family Archive: one container, two mounts.
#   /data     read-write: trees (GEDCOM), history, users, thumbnail cache. Back this up.
#   /library  read-only:  the family file share. Never written to.

# Node.js 26 is the long-term-support line until April 2029 (see docs/MAINTENANCE.md).
ARG NODE_VERSION=26

# ---- Build ------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: no dependency gets to run code at install time. Everything needed
# (sharp, better-sqlite3, the build tools) ships prebuilt binaries for linux x64/arm64.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY . .
RUN npm run build \
 && npm prune --omit=dev --ignore-scripts --no-audit --no-fund \
 && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32

# ---- Run --------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim
# poppler-utils: pdftoppm, for PDF thumbnails. tini: forwards signals and reaps processes.
RUN apt-get update \
 && apt-get install -y --no-install-recommends poppler-utils tini \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    LIBRARY_DIR=/library

WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/models ./models

# The app runs as the unprivileged "node" user (uid 1000). A named volume for /data
# inherits this ownership; for a bind mount, see docs/INSTALL.md.
RUN mkdir -p /data /library && chown node:node /data
USER node

VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server/main.js"]
