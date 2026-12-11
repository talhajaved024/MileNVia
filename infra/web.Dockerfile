FROM node:26.13.0-bookworm-slim AS builder
WORKDIR /srv
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/contracts ./packages/contracts
COPY apps/web ./apps/web
RUN npm ci --workspace @pm/web --include-workspace-root && npm run build --workspace @pm/web && find apps/web/dist -name "*.map" -delete
FROM caddy:2-alpine
COPY infra/Caddyfile /etc/caddy/Caddyfile
COPY --from=builder /srv/apps/web/dist /srv/web
