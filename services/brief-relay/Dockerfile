FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    BRIEF_RELAY_HOST=0.0.0.0 \
    BRIEF_RELAY_PORT=8787 \
    BRIEF_RELAY_DB_PATH=/data/brief-relay.sqlite \
    BRIEF_RELAY_SCHEMA_PATH=/app/schema/assistant-brief-v1.schema.json

WORKDIR /app

COPY services/brief-relay/contract.js services/brief-relay/storage.js services/brief-relay/server.js ./
COPY docs/schemas/assistant-brief-v1.schema.json ./schema/assistant-brief-v1.schema.json

RUN mkdir -p /data && chown -R node:node /app /data

USER node
VOLUME ["/data"]
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
