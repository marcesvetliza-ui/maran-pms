FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY services/assistant-backup-supervision/package.json services/assistant-backup-supervision/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY services/assistant-backup-supervision services/assistant-backup-supervision
COPY server/xenia-pms/supervision-evidence.ts server/xenia-pms/supervision-evidence.ts
COPY server/xenia-operations/alerts.ts server/xenia-operations/alerts.ts
RUN node services/assistant-backup-supervision/build.mjs
FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/dist/assistant-backup-supervision/monitor.cjs ./monitor.cjs
USER node
CMD ["node", "monitor.cjs", "check-once"]
