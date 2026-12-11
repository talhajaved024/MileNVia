FROM node:26.13.0-bookworm-slim AS deps
WORKDIR /srv
COPY package*.json ./
COPY apps/api/package.json apps/api/package.json
COPY packages/contracts/package.json packages/contracts/package.json
RUN npm ci --workspace @pm/api --omit=dev --ignore-scripts --no-audit
FROM node:26.13.0-bookworm-slim
ENV NODE_ENV=production
WORKDIR /srv
COPY --from=deps /srv/node_modules ./node_modules
COPY apps/api ./apps/api
COPY db ./db
COPY packages/contracts/openapi.yaml ./packages/contracts/openapi.yaml
# The app runs as `node`: make the code readable whatever the build host's file modes are (the VPS checkout is
# written by a root process with umask 077, which once left changed files unreadable in the image).
RUN chmod -R a+rX /srv/apps /srv/db /srv/packages && install -d -m 0700 -o node -g node /data/db /data/uploads /data/results /backups
USER node
CMD ["node","apps/api/server.mjs"]
