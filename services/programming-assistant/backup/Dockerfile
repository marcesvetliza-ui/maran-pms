FROM node:22-bookworm-slim AS build
WORKDIR /app/services/programming-assistant/backup
COPY services/programming-assistant/backup/package.json services/programming-assistant/backup/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY services/programming-assistant/backup/archive.ts services/programming-assistant/backup/config.ts services/programming-assistant/backup/postgres.ts services/programming-assistant/backup/offsite.ts services/programming-assistant/backup/cli.ts services/programming-assistant/backup/build.mjs ./
COPY services/programming-assistant/backup/secret-check.ts ./
COPY services/programming-assistant/backup/storage-check.ts ./
COPY services/programming-assistant/recovery-hold.ts ../recovery-hold.ts
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM postgres:18-bookworm AS pg-client
RUN mkdir /xenia-pg-client && cp /usr/lib/postgresql/18/bin/pg_dump /usr/lib/postgresql/18/bin/pg_restore /xenia-pg-client/ && cp -L /usr/lib/*-linux-gnu/libpq.so.5 /xenia-pg-client/libpq.so.5

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends coreutils libpq5 liblz4-1 libzstd1 libgssapi-krb5-2 libldap-2.5-0 && rm -rf /var/lib/apt/lists/*
COPY --from=pg-client /xenia-pg-client/pg_dump /xenia-pg-client/pg_restore /usr/local/bin/
COPY --from=pg-client /xenia-pg-client/libpq.so.5 /usr/local/lib/libpq.so.5
RUN ldconfig && pg_dump --version && pg_restore --version && timeout --version >/dev/null
COPY --from=build --chown=node:node /app/services/programming-assistant/backup/node_modules ./node_modules
COPY --from=build --chown=node:node /app/services/programming-assistant/backup/dist/backup.mjs ./backup.mjs
USER node
CMD ["timeout", "-k", "5s", "120s", "node", "backup.mjs", "once"]
