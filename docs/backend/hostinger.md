# Deploy pm.brandmatrix.com on the shared Hostinger VPS

The existing Whatix deployment uses host Nginx for HTTPS and a systemd timer that fetches GitHub main every two minutes. MileNVia follows the same pattern with its own checkout, service, volumes and loopback listener.

| Setting | MileNVia |
|---|---|
| Repository and deployment branch | `talhajaved024/MileNVia`, `main` |
| Host directory and Compose project | `/opt/milenvia`, `milenvia` |
| Public address | `https://pm.brandmatrix.com` |
| Host Nginx upstream | `127.0.0.1:8082` |
| PM Docker subnets | `172.29.64.0/24` (API), `172.29.65.0/24` (Nginx-facing bridge) |

## First installation

Run the following in a root Bash shell on the VPS. The owner enables updates after reviewing the release, authorized browser evidence and CI. Protect main on GitHub with required review and verification checks before merge. The timer treats every commit on main as approved for deployment.

1. Point the DNS A record for `pm.brandmatrix.com` to the VPS. If publishing AAAA, verify IPv6 reaches the same Nginx site and enable its IPv6 listener. Check that Docker Compose supports `!override` (2.24.4 or newer), port 8082 is available and the PM subnets do not overlap existing Docker networks or host routes. Use a read-only GitHub deploy key for this repository and verify the GitHub SSH host key. The service uses the root account's SSH configuration. If Whatix already selects a key for github.com, configure a separate SSH host alias and use that alias in the clone URL below.

2. Clone the reviewed main revision. Keep the production environment outside the checkout.

   ```bash
   umask 077
   install -d -m 0700 /opt/milenvia
   cd /opt/milenvia
   git clone --branch main git@github.com:talhajaved024/MileNVia.git repo
   install -m 0600 repo/.env.example .env
   ```

   Set `DOMAIN=pm.brandmatrix.com` in `/opt/milenvia/.env`. Generate a fresh production `SESSION_SECRET` with `openssl rand -hex 32`, store it privately and keep a recovery copy. Set `GMAIL_USER` and `GMAIL_APP_PASSWORD` for the sender. Compose supplies the API with `ORIGIN=https://pm.brandmatrix.com` so invite and reset links use the public URL.

3. Add a separate Nginx site and issue its certificate. The Whatix deployment notes record Ubuntu 24.04 with Whatix in `/etc/nginx/conf.d/whatix.conf` and Frappe sharing the listener. Use the same conf.d layout and installed Certbot Nginx plugin. Check `nginx -T` first for an existing block for this exact hostname. Integrate the PM location there if one already exists. On a fresh site:

   ```bash
   install -m 0644 repo/infra/hostinger/pm.nginx.conf /etc/nginx/conf.d/milenvia.conf
   nginx -t && systemctl reload nginx
   certbot --nginx --redirect -d pm.brandmatrix.com
   ```

4. Build and initialize a **fresh installation only**. Enter the real CEO email and a password of at least 10 characters. The following prompts keep the password out of shell history. Enroll the authenticator and securely save the recovery codes printed by the enrollment command.

   ```bash
   cd /opt/milenvia
   pm=(docker compose --env-file /opt/milenvia/.env -p milenvia -f repo/compose.yaml -f repo/infra/hostinger/compose.yaml)
   "${pm[@]}" config --quiet
   "${pm[@]}" build api edge
   "${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs init
   read -rp 'Production CEO email: ' ceo_email
   read -rsp 'Initial CEO password: ' ceo_password; echo
   printf '%s' "$ceo_password" | "${pm[@]}" run --rm -T --no-deps -e BOOTSTRAP_PASSWORD_FILE=/tmp/initial api sh -ec 'umask 077; cat > "$BOOTSTRAP_PASSWORD_FILE"; exec node apps/api/operator.mjs bootstrap "$1"' sh "$ceo_email"
   unset ceo_password
   "${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs enroll-mfa "$ceo_email"
   "${pm[@]}" up -d --no-build --wait --wait-timeout 90
   curl -fsS https://pm.brandmatrix.com/api/v1/health/ready
   ```

   Verify the web app and CEO login in a browser with MFA. Verify a real invite and reset with an authorized inbox. Confirm Whatix and Frappe still serve their respective hostnames. For an existing installation, preserve its database, uploads and session secret and use the upgrade procedure in the operations guide.

5. Install the updater after accepting the initial deployment. Record the exact healthy checkout to avoid a duplicate first rollout.

   ```bash
   cd /opt/milenvia
   printf 'live %s\n' "$(git -C repo rev-parse HEAD)" > .update-status
   install -m 0755 repo/infra/hostinger/update.sh /usr/local/sbin/milenvia-update
   install -m 0644 repo/infra/hostinger/milenvia-update.{service,timer} /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now milenvia-update.timer
   systemctl list-timers milenvia-update.timer
   ```

## Updates and recovery

The timer fetches main using the VPS deployment key. On a new commit it builds both images while the current containers serve traffic. It then stops the API, snapshots SQLite and uploaded files under `/backups/pre-...`, applies migrations, starts the services and checks API readiness plus the web page through the PM listener. Allow for downtime during the snapshot, migration and restart. Review available disk space and retain verified encrypted off-host backups.

Inspect `journalctl -u milenvia-update.service` and `/opt/milenvia/.update-status`. A failed revision stays marked `attempt`; the timer can deploy a subsequent main commit. After correcting a transient failure, use `/usr/local/sbin/milenvia-update --retry`. For manual recovery stop the timer and wait for the active service to finish. If a build failed before the API stop, the old containers continue serving. After a migration failure inspect the snapshot and schema state before restarting. Roll back the application and data together using the isolated restore procedure. Reinstall the host copy when changing the updater or units, and run `systemctl daemon-reload` after unit changes. [Backend operations guide](operations.md)
