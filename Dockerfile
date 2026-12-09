# Private PostgreSQL 18 client bundle; the Maran source database uses PG18.
# Keep both Node stages on the same Debian release as this client.
FROM postgres:18.7-bookworm AS pg18-client
RUN mkdir -p /postgresql18/bin /postgresql18/lib \
    && cp /usr/lib/postgresql/18/bin/pg_dump /usr/lib/postgresql/18/bin/pg_restore /postgresql18/bin/ \
    && maran_libpq_path="$(ldd /usr/lib/postgresql/18/bin/pg_dump | awk '$1=="libpq.so.5" {print $3}')" \
    && test -n "$maran_libpq_path" \
    && cp -L "$maran_libpq_path" /postgresql18/lib/libpq.so.5

# ── Stage 1: build ──────────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS builder

WORKDIR /app

# System deps for native modules (pdfkit, etc.)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

# Install tsx globally so it's always in PATH regardless of devDep resolution
RUN npm install -g tsx

COPY package*.json ./

# Install all project deps. --ignore-scripts avoids hanging postinstall hooks.
RUN npm install --legacy-peer-deps --ignore-scripts

COPY . .

# Build using the globally-installed tsx
ARG VITE_SPA_FUNDING_UI
ARG RAILWAY_GIT_COMMIT_SHA
ARG BUILD_COMMIT_SHA
RUN tsx script/build.ts

# ── Stage 2: production ──────────────────────────────────────────────────────
FROM node:20-bookworm-slim AS production

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ libpq5 liblz4-1 libzstd1 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=pg18-client /postgresql18 /opt/postgresql18
RUN LD_LIBRARY_PATH=/opt/postgresql18/lib /opt/postgresql18/bin/pg_dump --version \
    && LD_LIBRARY_PATH=/opt/postgresql18/lib /opt/postgresql18/bin/pg_restore --version

COPY package*.json ./

# Production deps only — much lighter, avoids OOM
RUN npm install --omit=dev --legacy-peer-deps --ignore-scripts

# Copy compiled output from builder
COPY --from=builder /app/dist ./dist

ENV NODE_ENV=production
EXPOSE 5000

CMD ["node", "dist/index.cjs"]
