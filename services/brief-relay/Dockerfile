FROM node:24-alpine@sha256:e67514e5d0f6c46656005e1b693b2ec9d52e80b641307de684d4a015ba7a4eaf

ENV NODE_ENV=production \
    BRIEF_RELAY_HOST=0.0.0.0 \
    BRIEF_RELAY_PORT=8787 \
    BRIEF_RELAY_DB_PATH=/data/brief-relay.sqlite \
    BRIEF_RELAY_SCHEMA_PATH=/app/schema/assistant-brief-v1.schema.json

WORKDIR /app

COPY services/brief-relay/contract.js services/brief-relay/storage.js services/brief-relay/server.js ./
COPY docs/schemas/assistant-brief-v1.schema.json ./schema/assistant-brief-v1.schema.json

RUN apk upgrade --no-cache libcrypto3 libssl3 \
    && rm -rf -- /usr/local/lib/node_modules /opt/yarn-v1.22.22 \
    && rm -f -- /usr/local/bin/corepack /usr/local/bin/npm /usr/local/bin/npx \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg \
    && mkdir -p /data \
    && chown node:node /data \
    && chmod 0700 /data

USER node
VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
