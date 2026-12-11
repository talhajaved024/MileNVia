# Self-hosted project management

The Node 26.13 API lives in apps/api. SQLite runs in a worker thread and persists to a local WAL database. Claude Code owns the React workspace. The root specification and AGENTS.md define ownership.

From the root, run npm ci and npm run dev. The API listens on 127.0.0.1:3001. A new development installation writes six randomly generated test logins to the ignored .local/dev/credentials.json file. Start the web application in another terminal with npm run dev --workspace @pm/web. Open http://localhost:5173.

Run npm test, npm run contracts:check, npm run typecheck and npm run bench from the root. The benchmark creates an isolated full-size dataset. For production operations see [operations](docs/backend/operations.md). See [handoff](docs/backend/api-handoff.md) and [verification status](docs/backend/status.md) before integrating or deploying.

Production runs at https://pm.brandmatrix.net on a shared Hostinger VPS. A push to `main` deploys automatically once every GitHub Actions check passes: CI moves the `production` branch and the server picks it up within two minutes. Installation, everyday server commands and recovery steps are in the [Hostinger deployment guide](docs/backend/hostinger.md).
