FROM node:22-bookworm-slim AS build
WORKDIR /app/services/programming-assistant/recovery-lab
COPY services/programming-assistant/recovery-lab/package*.json ./
RUN npm ci --no-audit --no-fund
COPY services/programming-assistant /app/services/programming-assistant
COPY shared /app/shared
RUN npm run build && npm prune --omit=dev --no-audit --no-fund
FROM postgres@sha256:d61945156bb80d74caf2b77220d826eca2c1bc4e28fc8d9a4b3b7addd490ad3d
COPY --from=build /usr/local/bin/node /usr/local/bin/node
WORKDIR /lab
COPY --from=build --chown=postgres:postgres /app/services/programming-assistant/recovery-lab/node_modules ./node_modules
COPY --from=build --chown=postgres:postgres /app/services/programming-assistant/recovery-lab/dist ./
ENV NODE_ENV=production
USER postgres
CMD ["timeout", "-k", "10s", "360s", "node", "runner.mjs"]
