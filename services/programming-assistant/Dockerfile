FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY services/programming-assistant/package.json services/programming-assistant/package-lock.json ./
RUN npm ci
COPY services/programming-assistant ./services/programming-assistant
RUN npm ci --prefix services/programming-assistant/agent --ignore-scripts
COPY shared ./shared
RUN node services/programming-assistant/build.mjs
RUN npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production APP_ENV=pilot
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/assistant.mjs ./assistant.mjs
COPY --chown=node:node server ./server
COPY --chown=node:node client/src ./client/src
COPY --chown=node:node shared ./shared
COPY --chown=node:node docs ./docs
USER node
CMD ["node", "assistant.mjs"]
