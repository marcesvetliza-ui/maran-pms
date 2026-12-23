FROM node:24.19.0-bookworm-slim
RUN apt-get update -qq && apt-get install -y --no-install-recommends ca-certificates python3-numpy tini \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY server ./server
COPY shared ./shared
COPY script ./script
COPY scripts ./scripts
COPY client/src ./client/src
ARG RAILWAY_GIT_COMMIT_SHA
ENV RAILWAY_GIT_COMMIT_SHA=$RAILWAY_GIT_COMMIT_SHA NODE_ENV=test D4_ENTRY=true
RUN node script/build-xenia-pms.mjs --schema-only
USER node
ENTRYPOINT ["/usr/bin/tini","--"]
CMD ["node","--max-old-space-size=384","--import","tsx","server/executive/d4-service.entry.ts"]
