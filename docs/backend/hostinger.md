# Deploy pm.brandmatrix.net on the shared Hostinger VPS

Owner: Claude Code (deployment owner since 2026-12-10, see `CLAUDE.md`); the original runbook was written by Codex.
The VPS (Hostinger KVM 4, Ubuntu 24.04, `72.62.248.232`) already runs Whatix (`whatix.brandmatrix.net`, loopback
`127.0.0.1:8081`) and Frappe behind host Nginx. MileNVia follows the same pattern with its own checkout, Compose
project, volumes and loopback listener.

| Setting | MileNVia |
|---|---|
| Repository | `https://github.com/talhajaved024/MileNVia`, **public** for now (owner decision 2026-12-11): the VPS fetches over HTTPS without a key. If it becomes private, follow step 2b |
| Deployed branch | `production`, moved by CI only (see below) |
| Host directory and Compose project | `/opt/milenvia`, `milenvia` |
| Public address | `https://pm.brandmatrix.net` (`brandmatrix.com` belongs to someone else) |
| Host Nginx upstream | `127.0.0.1:8082` |
| PM Docker subnets | `172.29.64.0/24` (API, internal), `172.29.65.0/24` (Nginx-facing bridge) |
| Timers | `milenvia-update.timer` (every 2 min), `milenvia-backup.timer` (02:45 daily) |

## Deployment status: resume here (resumed 2026-12-11)

**Done**
- Deployment files: `infra/Caddyfile` (cache headers, missing-asset 404, live-stream flushing, security headers),
  `infra/hostinger/*` (domain from `.env`, `production`-branch updater, nightly backup script and timer), `.gitattributes`
  (LF for scripts). The edge container is read-only with only `NET_BIND_SERVICE` (BE-SEC-01).
- Local rehearsal on Docker Desktop with the exact Hostinger Compose layout plus an Nginx copy of `pm.nginx.conf`
  (2026-12-10): 15/15 smoke checks, nightly backup + verify + pruning, offline `upgrade` + restart healthy.
- **DNS (2026-12-11):** `pm.brandmatrix.net` resolves only to `72.62.248.232` (8.8.8.8 and 1.1.1.1, no AAAA). The
  VPS Nginx answers it with a 404 until the PM site is installed.
- **CI re-enabled (2026-12-11):** `verify.yml` runs on every push and pull request again. A push to `main` that passes
  every job moves `production`.

**Resume in this order**
1. Push to `main` and watch the run. It must pass all three jobs, and `promote` must create the `production` branch.
2. VPS read-only checks (step 2 below).
3. Steps 3–7 below, one at a time.

**Gmail:** the owner confirmed on 2026-12-10 that invitation and password-reset emails arrive in a real Gmail inbox
from the local environment (the earlier 535 is resolved). On the VPS, enter the same `GMAIL_USER` and App Password in
`/opt/milenvia/.env` with `nano` on the server (step 3), never in chat or Git, then verify one real invite and reset.

**Open decisions:** off-host backup destination (until then backups share the VPS disk); production CEO email.

## How a change reaches production

1. Commit and push to `main` (or merge a pull request into it).
2. GitHub Actions `Verify workspace` runs lint, typecheck, unit tests, the production build, the full browser suite
   against the real API, the dependency audit, and starts this exact Compose layout (health, SPA, cache headers).
3. Only if every job passes, the `promote` job fast-forwards `production` to that commit.
4. Within about two minutes the VPS timer sees the new `production` commit and runs `/usr/local/sbin/milenvia-update`:
   it builds both images while the old containers keep serving, stops the API, snapshots SQLite and uploads to
   `/backups/pre-<sha>-<time>`, applies migrations, starts the new containers and checks API readiness and the page.
   Expect a short outage (seconds) during snapshot, migration and restart. Signed-in users stay signed in.
5. `/opt/milenvia/.update-status` reads `live <sha>` after a healthy rollout, or `attempt <sha>` after a failure. A failed
   revision is not retried automatically: push a fix (a newer commit deploys), or run `milenvia-update --retry`.

A commit whose CI fails never deploys. To deploy without the timer, run `systemctl start milenvia-update.service`.

## First installation (fresh: only the CEO account)

Terminal labels: **hPanel** (Hostinger web panel), **VPS** (root Bash over SSH), **Browser**.

### 1. DNS (hPanel)

Domains → `brandmatrix.net` → DNS records. Remove every existing `A`, `AAAA` and `CNAME` record named `pm` (a
"subdomain" created under Websites points at shared hosting, `145.79.x.x`). Add `A pm 72.62.248.232`, TTL 300. If the
subdomain also exists under Websites, delete it there, or hPanel may restore its records.

Check from any machine: `nslookup pm.brandmatrix.net 8.8.8.8` returns only `72.62.248.232`.

### 2. Read-only checks (VPS)

```bash
docker compose version            # 2.24.4 or newer (the override uses !override)
ss -ltnp | grep -E ':8082\b' || echo "8082 free"
docker network inspect $(docker network ls -q) --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}} {{end}}'
ip route | grep -E '172\.29\.6[45]\.' || echo "no route overlap"
nginx -T 2>/dev/null | grep -nE 'server_name .*pm\.brandmatrix' || echo "no existing PM site"
df -h / ; free -h
```

The PM subnets must not appear in the network or route list, and nothing may listen on 8082.

### 2b. Only if the repository becomes private: read-only deploy key (VPS, then GitHub)

Skip this step while the repository is public. To switch an existing installation later, do this step, then run
`git -C /opt/milenvia/repo remote set-url origin git@github-milenvia:talhajaved024/MileNVia.git`. The VPS gets its own key, which can only read this one repository. Its private half never
leaves the server, and it is never given write access, so a compromised VPS cannot change the code.

```bash
install -d -m 0700 /root/.ssh
ssh-keygen -t ed25519 -N '' -C 'milenvia-vps-deploy-readonly' -f /root/.ssh/milenvia_deploy
ssh-keyscan -t ed25519 github.com 2>/dev/null > /tmp/github_host
ssh-keygen -lf /tmp/github_host     # must be SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU (ED25519)
```

Compare the fingerprint with GitHub's published list ("GitHub's SSH key fingerprints" on docs.github.com). Only if it
matches:

```bash
cat /tmp/github_host >> /root/.ssh/known_hosts && rm /tmp/github_host
grep -q '^Host github-milenvia$' /root/.ssh/config 2>/dev/null || printf '\nHost github-milenvia\n  HostName github.com\n  User git\n  IdentityFile /root/.ssh/milenvia_deploy\n  IdentitiesOnly yes\n' >> /root/.ssh/config
chmod 600 /root/.ssh/config
cat /root/.ssh/milenvia_deploy.pub
```

**GitHub:** repository → Settings → Deploy keys → Add deploy key. Title `VPS milenvia (read-only)`, paste the line
printed by the last command (it starts with `ssh-ed25519`), and leave **Allow write access** unticked.

Check (VPS): `ssh -T git@github-milenvia` answers "Hi talhajaved024/MileNVia! You've successfully authenticated, but
GitHub does not provide shell access." (exit code 1 is normal).

### 3. Checkout and settings (VPS)

```bash
umask 077
install -d -m 0700 /opt/milenvia
cd /opt/milenvia
git clone --branch production https://github.com/talhajaved024/MileNVia.git repo
install -m 0600 repo/.env.example .env
printf 'DOMAIN=pm.brandmatrix.net\nSESSION_SECRET=%s\nGMAIL_USER=\nGMAIL_APP_PASSWORD=\n' "$(openssl rand -hex 32)" > .env
```

Keep a private copy of `SESSION_SECRET` (password manager): it encrypts enrolled authenticators and is needed to
restore any backup. Leave both Gmail values empty to share invitation and reset links by hand. To send them by email,
set `GMAIL_USER` and a Google App Password (`nano /opt/milenvia/.env`, never in chat or Git), then recreate the API.

### 4. Nginx site and certificate (VPS)

```bash
install -m 0644 /opt/milenvia/repo/infra/hostinger/pm.nginx.conf /etc/nginx/conf.d/milenvia.conf
nginx -t && systemctl reload nginx
certbot --nginx --redirect -d pm.brandmatrix.net
nginx -t && systemctl reload nginx
curl -sI https://whatix.brandmatrix.net | head -1    # Whatix still answers
```

Whatix found that the Frappe HTTPS block once limited key exchange to P-384, which broke browsers while curl worked:
open both sites in a browser after any shared Nginx change.

### 5. Build, initialize, create the CEO, enroll MFA, start (VPS)

```bash
cd /opt/milenvia
pm=(docker compose --env-file /opt/milenvia/.env -p milenvia -f repo/compose.yaml -f repo/infra/hostinger/compose.yaml)
"${pm[@]}" config --quiet
"${pm[@]}" build api edge
"${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs init
read -rp 'Production CEO email: ' ceo_email
read -rsp 'Initial CEO password (10+ characters): ' ceo_password; echo
printf '%s' "$ceo_password" | "${pm[@]}" run --rm -T --no-deps -e BOOTSTRAP_PASSWORD_FILE=/tmp/initial api sh -ec 'umask 077; cat > "$BOOTSTRAP_PASSWORD_FILE"; exec node apps/api/operator.mjs bootstrap "$1"' sh "$ceo_email"
unset ceo_password
"${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs enroll-mfa "$ceo_email"
"${pm[@]}" up -d --no-build --wait --wait-timeout 90
curl -fsS https://pm.brandmatrix.net/api/v1/health/ready; echo
```

`enroll-mfa` prints an authenticator secret (type it into Google Authenticator, Microsoft Authenticator or 1Password
as a time-based key) and eight single-use recovery codes. Store the codes offline; do not paste them anywhere.

### 6. Acceptance (Browser)

In a private window: open `https://pm.brandmatrix.net`, sign in as the CEO with the authenticator code, invite one
person (copy the link if Gmail is not configured), redeem it in another private window, and confirm Whatix and
Frappe still load on their own hostnames.

### 7. Automatic updates and nightly backups (VPS)

```bash
cd /opt/milenvia
printf 'live %s\n' "$(git -C repo rev-parse HEAD)" > .update-status
install -m 0755 repo/infra/hostinger/update.sh /usr/local/sbin/milenvia-update
install -m 0755 repo/infra/hostinger/backup.sh /usr/local/sbin/milenvia-backup
install -m 0644 repo/infra/hostinger/milenvia-{update,backup}.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl start milenvia-backup.service && journalctl -u milenvia-backup.service -n 5 --no-pager
systemctl enable --now milenvia-update.timer milenvia-backup.timer
systemctl list-timers 'milenvia-*'
```

Reinstall the host copies (the `install` lines plus `daemon-reload`) whenever `update.sh`, `backup.sh` or a unit changes.

## Operations

| Task | Command (VPS) |
|---|---|
| What is live | `cat /opt/milenvia/.update-status; git -C /opt/milenvia/repo log -1 --oneline` |
| Update log | `journalctl -u milenvia-update.service -n 80 --no-pager` |
| Container logs | `cd /opt/milenvia && docker compose -p milenvia logs --tail 100 api edge` |
| Retry a failed revision | `/usr/local/sbin/milenvia-update --retry` |
| Pause deployments | `systemctl stop milenvia-update.timer` (start it again to resume) |
| List backups | `docker run --rm -v milenvia_backups:/b alpine ls -1 /b` |

Backups: nightly snapshots keep 14 days, pre-upgrade snapshots keep the 10 newest, all in the `milenvia_backups`
volume **on the same disk**. Off-host copies are not configured yet: until they are, losing the VPS disk loses the
backups too. Restore and secret rotation follow the [operations guide](operations.md); a rollback restores the
application and the data together.
