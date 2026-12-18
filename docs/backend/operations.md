# Linux operator guide

## Bug workflow rollout (contract 0.22.1)

Before applying migration 019, review existing bug comments with the owner. The submitting reporter with current membership can read the entire task discussion after this upgrade. Confirm older discussions are appropriate to share. Keep the pre-upgrade snapshot. The migration preserves event IDs and rebuilds task_events, so allow disk space for the copy and indexes.

The API job loop checks SQLite for overdue resolved bugs on startup and approximately every ten seconds in batches of 100. New resolutions set an absolute deadline 24 hours later. Reopening or closing clears the deadline. Archived projects and tasks are skipped. Inspect audit action autoCloseBug and task history for automated transitions. Restore the pre-upgrade snapshot with its matching application version if rollback is necessary.

For pm.brandmatrix.net on the VPS shared with Whatix, use the [Hostinger deployment runbook](hostinger.md).

Use one API instance, local SSD storage, Node 26.13.x and a reverse proxy. Keep database, uploads and backup directories private to the service account. SQLite foreign keys, WAL, FULL synchronous mode, a 250 ms busy timeout and checksum-verified migrations apply per connection. Ordinary API startup verifies migration state. Startup refuses an older or unknown schema. Scale reads only after profiling. Multiple writer hosts require a different database architecture.

Copy .env.example to a mode-0600 .env file. Set DOMAIN to the real hostname and SESSION_SECRET to at least 32 random bytes encoded as text. Retain an encrypted copy of the secret for recovering enrolled TOTP credentials. Configure DNS and inbound TCP 80/443 for Caddy. Keep the API network private. Match the proxy address in compose if changing its subnet. The Caddy configuration terminates TLS and serves the web build.

### Gmail invitation and password reset delivery

Set `GMAIL_USER` to the dedicated sending mailbox and `GMAIL_APP_PASSWORD` to a Google App Password for that mailbox in the private API environment. Enable 2-Step Verification on the account to create an App Password. Some organization policies restrict this option. Keep the credential out of chat, the web build and source control. [Google account setup](https://support.google.com/accounts/answer/185833)

Compose reads the private root `.env`. Set `DOMAIN` to the hostname invitees can reach. After applying the reviewed build and configuration, recreate the API service. It uses TLS on `smtp.gmail.com:465`. Allow outbound DNS and TCP 465 from the API network. The API service exposes no host port.

For a local integration run, supply `ORIGIN` as the browser origin accessible to the test recipient and restart `npm run dev`, which loads the root `.env`. A localhost link only works on the machine running the web app. The dev API maintains its own signing secret under `PM_DEV_DIR` (default `.local/dev/session-secret`). The root `SESSION_SECRET` can stay empty for local development. Production Compose requires it for sessions. Both Gmail settings blank select manual sharing. An incomplete production configuration stops startup. Development allows staging the sender address first and prints a reminder until its password is supplied.

Gmail acceptance records the SMTP server's acknowledgment. If delivery is unconfirmed, check the mailbox credential and outbound connection, then use the CEO's resend action. Resending rotates the token immediately, even when the new delivery is unconfirmed. A CEO can resend to an existing pending user. For live evidence, use an authorized test mailbox, verify receipt and redeem once. Exclude links and credentials from screenshots and logs.

CEO-issued password resets use the same Gmail settings and the registered address. A new reset invalidates an earlier reset. The existing password and session remain usable until someone redeems the new link. A completed reset revokes the active session.

### Upgrade to single-session login

Apply migration 014 with the normal offline upgrade and backup procedure. For an account with multiple valid sessions, the upgrade keeps the most recent login and signs out the older sessions. Idle-expired and absolute-expired sessions are removed. A unique index enforces one active session row per account. Replacement notices use only the hash of a displaced token until its original absolute expiry. Housekeeping removes expired notice records in indexed batches. Clients can show the sign-out reason after an API request or stream check, including after the API restarts.

### Installation

On a new Linux host run these commands from the repository. Supply a password of at least 10 characters in a protected operator-created file readable by UID 1000. Keep enrollment output private. Two-factor enrollment is optional for all roles, including CEOs. Once enrolled, a second factor is required at sign-in.

```sh
docker compose build
docker compose run --rm api node apps/api/operator.mjs init
docker compose run --rm -v "$PWD/ceo-password:/run/ceo-password:ro" -e BOOTSTRAP_PASSWORD_FILE=/run/ceo-password api node apps/api/operator.mjs bootstrap ceo@example.org
docker compose run --rm api node apps/api/operator.mjs enroll-mfa ceo@example.org
docker compose up -d
docker compose ps
```

### Lost authenticator

Anyone who still has their password and authenticator or a recovery code can use Settings → Security → Replace authenticator or Turn off two-factor. If they have lost both, the CEO removes it in the app: Admin → People → the person's actions →
Reset two-factor (confirmed with the CEO's password; not available for CEO accounts). For a CEO, or without the app,
the operator on the host either:

- replaces the factor and prints a new key and eight recovery codes to hand over privately (any account; the only
  local operator recovery option for a production CEO):
  `docker compose run --rm api node apps/api/operator.mjs enroll-mfa person@example.org`
- or removes the factor, so the person signs in with the password alone and sets it up again in Settings (refused for
  the production CEO): `docker compose run --rm api node apps/api/operator.mjs reset-mfa person@example.org`

Both end the person's sessions, delete their old recovery codes and are written to the audit log. Confirm the
person's identity outside the app before running either.

### Backups

For a nightly snapshot, use the following command with a unique destination. Keep encrypted off-host copies and retain the manifest, database and immutable objects together. The proposed 7 daily, 4 weekly and 3 monthly retention schedule requires owner approval. The compose backup volume is on-host. Copying to independent storage and monitoring free space, WAL growth, backup freshness and failures are operator duties.

```sh
docker compose exec api node apps/api/operator.mjs backup /backups/nightly-$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec api node apps/api/operator.mjs verify
```

Before upgrading, stop traffic and the API, preserve the old images and build the candidate. Use docker compose run --rm api node apps/api/operator.mjs upgrade /backups/pre-upgrade-UNIQUE. The upgrade command holds an exclusive installation lease across the backup and migration. A running API blocks the upgrade before it creates the backup directory. Start the API, verify readiness, authenticated login and representative projects through the proxy before reopening traffic.

Restore into a new directory using node apps/api/operator.mjs restore BACKUP_DIR NEW_DIR. The output contains restored.sqlite and uploads/. Restore checks database and object hashes, migration checksums, foreign keys and integrity. With the original secret in an isolated environment, verify an authorized login, representative tasks and attachment download. For a live rollback the human operator stops the services, mounts the verified database and object tree in fresh volumes, restores matching images and secret, and runs revoke-sessions before reopening traffic. Preserve the previous volumes until acceptance. Never replace the live volume from inside an API request.

To rotate SESSION_SECRET, first verify a backup and retain its original secret in protected storage. Stop the API. Supply the current secret to the local operator environment and mount a file containing a distinct new random secret, setting NEW_SESSION_SECRET_FILE to its path. Run node apps/api/operator.mjs rotate-secret. After success, set SESSION_SECRET to the new value and restart. Existing sessions are revoked; enrolled authenticators and unused recovery codes continue to work. Earlier backups require their matching old secret. A wrong decryption key rolls the database transaction back. Keep operator logs free of either secret.

Run `node scripts/compose-smoke.mjs` on a Linux Docker host to rehearse production Compose startup, trusted localhost TLS, SPA asset delivery, proxy security headers, authenticated API access and persistence across restart with temporary volumes. The local Compose configuration validated and the native production API restart drill passed. Live container execution requires a reachable Docker daemon.

No host deployment was performed. TLS issuance, restart persistence in Docker, rotated/encrypted off-host copies and measured RPO/RTO on the intended Linux host remain release gates.

## Bug Reporter rollout (contract 0.20.0)

Before a human-approved rollout, back up SQLite and uploads together, verify the backup and allow space for the accounts and attachment metadata rebuild in migration 016. Install the pinned Sharp package including its optional platform binaries in the API image. Use the updated Caddyfile and apply the matching host Nginx configuration from infra/hostinger/pm.nginx.conf after configuration checks. The larger request envelope applies only to report paths. Verify a real multipart submission over 1 MiB through both proxies in staging and verify a protected download. The API always rejects files of 5,000,000 bytes or more. Text snippets are UTF-8 downloads. Raster images are decoded and re-encoded without source metadata. Format validation is not an antivirus scan. Roll back using the matching pre-upgrade backup and previous images.
