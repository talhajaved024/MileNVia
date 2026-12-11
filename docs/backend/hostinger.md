# Deploy pm.brandmatrix.net on the shared Hostinger VPS

Owner: Claude Code (deployment owner since 2026-12-10, see `CLAUDE.md`); the original runbook was written by Codex.
The VPS (Hostinger KVM 4, Ubuntu 24.04, `72.62.248.232`) also runs Whatix (`whatix.brandmatrix.net`, loopback
`127.0.0.1:8081`) and Frappe behind the same host Nginx. MileNVia has its own checkout, Compose project, volumes and
loopback listener, so installing or updating it never touches the other apps.

| Setting | MileNVia |
|---|---|
| Repository | `https://github.com/talhajaved024/MileNVia`, **public** for now (owner decision 2026-12-11): the VPS fetches over HTTPS without a key. If it becomes private, follow [appendix A](#appendix-a-private-repository-read-only-deploy-key) |
| Deployed branch | `production`, moved by CI only |
| Host directory and Compose project | `/opt/milenvia`, `milenvia` |
| Settings file | `/opt/milenvia/.env` (root only, mode 600; never in Git or chat) |
| Public address | `https://pm.brandmatrix.net` (`brandmatrix.com` belongs to someone else) |
| Host Nginx site | `/etc/nginx/conf.d/milenvia.conf` → `127.0.0.1:8082` |
| TLS certificate | Let's Encrypt via certbot, renews automatically |
| PM Docker subnets | `172.29.64.0/24` (API, internal), `172.29.65.0/24` (Nginx-facing bridge) |
| Timers | `milenvia-update.timer` (every 2 min), `milenvia-backup.timer` (02:45 daily, server time) |

## Current status

- **Live since 2026-12-11** at `https://pm.brandmatrix.net`, first revision `637d457`. The production CEO account
  signed in with two-factor; Whatix kept answering 200 throughout.
- Gmail sending is configured in `/opt/milenvia/.env`.
- Step 8 (automatic updates and nightly backups) enabled on 2026-12-11. The first automatic deployment stopped the API
  on a file-permission bug (see `docs/backend/status.md` INC-01); fixed in the image and the updater. **After the fix
  is live, reinstall the host copy of the updater** (see the note under step 8).
- **Open:** off-host backup copies (today backups share the VPS disk); branch rules on GitHub for `main` and
  `production` (block force-push and deletion); pin the Docker base images to exact versions.

## How a change reaches production

1. Commit on your PC and push to `main` (or merge a pull request into it). Other branches only run the checks.
2. GitHub Actions `Verify workspace` runs lint, typecheck, unit tests, the production build, the full browser suite
   against the real API, the dependency audit, and starts this exact Compose layout. About 10 minutes (2026-12-11 run: 9.4).
3. Only if every job passes, the `promote` job fast-forwards `production` to that commit. A commit whose CI fails never
   reaches the VPS.
4. Within about two minutes the VPS timer sees the new `production` commit and runs `/usr/local/sbin/milenvia-update`:
   it builds both images while the old containers keep serving, stops the API, snapshots SQLite and uploads to
   `/backups/pre-<sha>-<time>`, applies database migrations, starts the new containers and checks API readiness and
   the page. Expect a few seconds of outage. Signed-in users stay signed in: sessions live in the database and the
   `SESSION_SECRET` does not change. Open tabs notice the new build within five minutes (or when the tab is shown
   again) and offer **Reload** in an "mile&via was updated" banner.
5. `/opt/milenvia/.update-status` reads `live <sha>` after a healthy rollout, or `attempt <sha>` after a failure. A
   failed revision is not retried automatically and the previous containers' data is in the pre-upgrade snapshot:
   read the update log (Operations below), then push a fix (a newer commit deploys) or run `milenvia-update --retry`.

Never edit files in `/opt/milenvia/repo` on the server: the updater refuses to deploy over local changes. Change the
code on the PC and push. To deploy at once instead of waiting for the timer: `systemctl start milenvia-update.service`.

## First installation, step by step

Done on 2026-12-11. Repeat it only for a new server or a fresh installation (it creates an empty database with only
the CEO account).

Where each step runs: **hPanel** (Hostinger web panel), **PowerShell** (your PC), **VPS** (the SSH window, as root),
**Browser**, **GitHub**. Run one step at a time and compare with the expected result before going on. Paste
commands exactly as written: words such as `ceo_email` are names bash fills in, not places to type your answer.

### Step 0. DNS (hPanel)

Domains → `brandmatrix.net` → DNS records. Remove every existing `A`, `AAAA` and `CNAME` record named `pm` (a
"subdomain" created under Websites points at shared hosting, `145.79.x.x`). Add `A pm 72.62.248.232`, TTL 300. If the
subdomain also exists under Websites, delete it there, or hPanel may restore its records.

**Expected** (any machine): `nslookup pm.brandmatrix.net 8.8.8.8` returns only `72.62.248.232`.

### Step 1. Push and let CI create `production` (PowerShell, GitHub)

Push the code to `main`. In GitHub → Actions, the `Verify workspace` run must pass all three jobs (verify,
deployment, promote).

**Expected:** a `production` branch exists on GitHub at the pushed commit. The VPS installs from this branch.

### Step 2. Connect to the VPS (PowerShell)

```powershell
ssh root@72.62.248.232
```

**Expected:** a root prompt such as `root@srv1214232:~#`. Every VPS step below runs in this window.

### Step 3. Read-only checks (VPS)

Nothing changes on the server.

```bash
docker compose version
ss -ltnp | grep -E ':8082\b' || echo "8082 free"
docker network inspect $(docker network ls -q) --format '{{.Name}} {{range .IPAM.Config}}{{.Subnet}} {{end}}'
ip route | grep -E '172\.29\.6[45]\.' || echo "no route overlap"
nginx -T 2>/dev/null | grep -nE 'server_name .*pm\.brandmatrix' || echo "no existing PM site"
df -h / ; free -h
```

**Expected:**
- Docker Compose 2.24.4 or newer (the override file uses `!override`). 2026-12-11: v5.8.0.
- `8082 free`, `no route overlap`, `no existing PM site`.
- No `172.29.64.` or `172.29.65.` subnet in the network list (Whatix uses `172.17`/`172.18`).
- Several GB free on `/` and a few GB of memory available (2026-12-11: 144 GB, 5.5 GB).

### Step 4. App folder and settings file (VPS)

```bash
umask 077
install -d -m 0700 /opt/milenvia
cd /opt/milenvia
printf 'DOMAIN=pm.brandmatrix.net\nSESSION_SECRET=%s\nGMAIL_USER=\nGMAIL_APP_PASSWORD=\n' "$(openssl rand -hex 32)" > .env
ls -l /opt/milenvia/.env
```

**Expected:** `-rw------- 1 root root … .env` (only root can read it).

**Save the session secret.** It encrypts enrolled authenticators and is needed to restore any backup. Show it on
the server only, `grep SESSION_SECRET /opt/milenvia/.env`, and copy it into a password manager.

**Gmail (optional).** Leave both Gmail values empty to share invitation and reset links by hand. To send them by
email:
1. `nano /opt/milenvia/.env`. The top bar must read `File: /opt/milenvia/.env` and show the four lines.
2. Move to the end of `GMAIL_USER=` and type the Gmail address; move to the end of `GMAIL_APP_PASSWORD=` and type the
   Google App Password (spaces are fine, the app removes them). Leave the first two lines alone.
3. Save: **Ctrl+O**, then **Enter** (it shows `Wrote 4 lines`), then **Ctrl+X**.
   If nano asks "Save file under DIFFERENT NAME?", the file name was changed: press **N**, then **Ctrl+X** and **N**
   to leave without saving, and start again at 1.

Check without showing any value:

```bash
for k in DOMAIN SESSION_SECRET GMAIL_USER GMAIL_APP_PASSWORD; do grep -q "^$k=." /opt/milenvia/.env && echo "$k: set" || echo "$k: EMPTY"; done
```

**Expected:** four `set` lines (or the two Gmail lines `EMPTY` if you skipped Gmail).

### Step 5. Download the code (VPS)

```bash
cd /opt/milenvia
git clone --branch production https://github.com/talhajaved024/MileNVia.git repo
git -C repo log -1 --oneline
```

**Expected:** `Cloning into 'repo'...`, then the commit that CI promoted in step 1.

### Step 6. Nginx site and HTTPS certificate (VPS)

```bash
install -m 0644 /opt/milenvia/repo/infra/hostinger/pm.nginx.conf /etc/nginx/conf.d/milenvia.conf
nginx -t && systemctl reload nginx
```

**Expected:** `configuration file /etc/nginx/nginx.conf test is successful`. If it says `failed`, stop: the `&&`
means Nginx was not reloaded, so the other sites are untouched.

```bash
certbot --nginx --redirect -d pm.brandmatrix.net
nginx -t && systemctl reload nginx
curl -sI https://whatix.brandmatrix.net | head -1
curl -sI https://pm.brandmatrix.net | head -1
```

**Expected:** `Successfully deployed certificate for pm.brandmatrix.net`, then Whatix `200 OK`, and PM
`502 Bad Gateway` (correct for now: HTTPS works, the app is not running yet).

Open `https://whatix.brandmatrix.net` in a browser too. Whatix once found that the Frappe HTTPS block limited key
exchange to P-384, which broke browsers while curl still worked: check both sites in a browser after any shared Nginx
change.

### Step 7. Build, create the database and CEO, enroll two-factor, start (VPS)

Keep the same SSH window for all of step 7: the `pm` shortcut disappears when you reconnect. After reconnecting, run
the `cd` and `pm=(…)` lines again first.

**7a. Build** (3–8 minutes; the other apps keep running):

```bash
cd /opt/milenvia
pm=(docker compose --env-file /opt/milenvia/.env -p milenvia -f repo/compose.yaml -f repo/infra/hostinger/compose.yaml)
"${pm[@]}" config --quiet && echo "config OK"
"${pm[@]}" build api edge
```

**Expected:** `config OK`, then `Image milenvia-edge Built` and `Image milenvia-api Built` with no `ERROR` lines.
Never run `config` without `--quiet`: it prints the secrets.

**7b. Database:**

```bash
"${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs init && echo "database created"
```

**Expected:** the `milenvia_*` networks and volumes are created, then `database created`. Run it once only; on an
existing installation it refuses ("Database exists").

**7c. CEO account.** Paste each line unchanged and answer at its prompt. The password does not appear while you
type; use a new one from the password manager and never paste it into chat.

```bash
read -rp 'Production CEO email: ' ceo_email
read -rsp 'Initial CEO password (10+ characters): ' ceo_password; echo
echo "email: $ceo_email  password length: ${#ceo_password}"
```

**Expected:** the email you typed and a length of 10 or more (0 means the `read` line was edited: repeat it).

```bash
printf '%s' "$ceo_password" | "${pm[@]}" run --rm -T --no-deps -e BOOTSTRAP_PASSWORD_FILE=/tmp/initial api sh -ec 'umask 077; cat > "$BOOTSTRAP_PASSWORD_FILE"; exec node apps/api/operator.mjs bootstrap "$1"' sh "$ceo_email" && echo "CEO created: $ceo_email"; unset ceo_password
```

**Expected:** `CEO created: <email>`. The password goes into the database as an Argon2id hash only.

**7d. Two-factor for the CEO** (recommended during bootstrap, optional for sign-in):

```bash
"${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs enroll-mfa "$ceo_email"
```

**Expected:** an authenticator secret and eight single-use recovery codes. **Do not paste this output anywhere.**
In Google Authenticator, Microsoft Authenticator or 1Password choose *Add account → Enter a setup key*, type the
secret, time-based. Store the recovery codes offline (password manager or paper).

**7e. Start:**

```bash
"${pm[@]}" up -d --no-build --wait --wait-timeout 90
for i in $(seq 1 15); do curl -fsS https://pm.brandmatrix.net/api/v1/health/ready && break; sleep 2; done; echo
"${pm[@]}" ps
```

**Expected:** `milenvia-api-1 Healthy`, `milenvia-edge-1 Healthy`, then `{"ok":true}`, and both containers `Up`.
A single `502` straight after start only means the web server was still starting: the loop above waits for it. If it
keeps failing, read `"${pm[@]}" logs --tail 40 edge api`.

### Step 8. Turn on automatic updates and nightly backups (VPS)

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

The first line marks the running revision as live so the updater does not rebuild it; the `start` line takes one
backup now to prove backups work.

**Expected:** backup log lines without `error` or `failed`, and two timers: `milenvia-update.timer` (next run within
2 minutes) and `milenvia-backup.timer` (next run at 02:45).

Reinstall the host copies (the `install` lines plus `daemon-reload`) whenever `update.sh`, `backup.sh` or a unit file
changes in Git: the updater runs the copy in `/usr/local/sbin`, not the one in the checkout.

```bash
cd /opt/milenvia
install -m 0755 repo/infra/hostinger/update.sh /usr/local/sbin/milenvia-update
install -m 0755 repo/infra/hostinger/backup.sh /usr/local/sbin/milenvia-backup
install -m 0644 repo/infra/hostinger/milenvia-{update,backup}.{service,timer} /etc/systemd/system/
systemctl daemon-reload
```

If a deployment fails, the site may be down (the API is stopped before migrating). Read the log
(`journalctl -u milenvia-update.service -n 80 --no-pager`), fix the cause, then run
`/usr/local/sbin/milenvia-update --retry`; it rebuilds and starts the release again. Run commands one per line: pasted
on one line, `cat file systemctl …` treats the second command as file names.

### Step 9. Acceptance (Browser)

In a private window:
1. Open `https://pm.brandmatrix.net` and sign in as the CEO with the authenticator code.
2. If the initial password was ever shown or shared, change it at once: Settings → Security → Change password.
3. Invite one person (with Gmail configured the email arrives; otherwise copy the link) and accept it in another
   private window.
4. Confirm `https://whatix.brandmatrix.net` and the Frappe site still load.

After step 8, push a small change to `main` and confirm it goes live: `cat /opt/milenvia/.update-status` shows the new
commit as `live` a few minutes after CI finishes.

## Operations

Commands that use `"${pm[@]}"` need the `cd` and `pm=(…)` lines from step 7a first.

| Task | Command (VPS) |
|---|---|
| What is live | `cat /opt/milenvia/.update-status; git -C /opt/milenvia/repo log -1 --oneline` |
| Update log | `journalctl -u milenvia-update.service -n 80 --no-pager` |
| Container state | `"${pm[@]}" ps` |
| Container logs | `"${pm[@]}" logs --tail 100 api edge` |
| Deploy now (skip the 2-minute wait) | `systemctl start milenvia-update.service` |
| Retry a failed revision | `/usr/local/sbin/milenvia-update --retry` |
| Pause deployments | `systemctl stop milenvia-update.timer` (start it again to resume) |
| Restart the app | `"${pm[@]}" restart api edge` |
| Sign everyone out (security incident only, never for a normal deployment) | `"${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs revoke-sessions` (the API may stay running) |
| Backup now | `systemctl start milenvia-backup.service` |
| List backups | `docker run --rm -v milenvia_backups:/b alpine ls -1 /b` |
| Change a Gmail setting | `nano /opt/milenvia/.env`, then `"${pm[@]}" up -d --no-build --force-recreate api` |
| Certificate renewal check | `certbot renew --dry-run` |
| Someone lost their authenticator and all recovery codes | Usually no server command: the CEO uses Admin → People → Reset two-factor. Without the app: `"${pm[@]}" run --rm -T --no-deps api node apps/api/operator.mjs reset-mfa <email>` (they set it up again in Settings). For the CEO: `… enroll-mfa <email>` prints a new key and codes. See [operations](operations.md#lost-authenticator) |

Backups: nightly snapshots keep 14 days, pre-upgrade snapshots keep the 10 newest, all in the `milenvia_backups`
volume **on the same disk**. Until off-host copies are configured, losing the VPS disk loses the backups too. Restore
and secret rotation follow the [operations guide](operations.md); a rollback restores the application and the data
together, and a backup restores only with the `SESSION_SECRET` that was in use when it was taken.

## Appendix A. Private repository: read-only deploy key

Skip this while the repository is public. The VPS gets its own key, which can only read this one repository. Its
private half never leaves the server, and it is never given write access, so a compromised VPS cannot change the code.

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

**Expected** (VPS): `ssh -T git@github-milenvia` answers "Hi talhajaved024/MileNVia! You've successfully
authenticated, but GitHub does not provide shell access." (exit code 1 is normal).

Then switch the existing checkout and make the repository private:

```bash
git -C /opt/milenvia/repo remote set-url origin git@github-milenvia:talhajaved024/MileNVia.git
git -C /opt/milenvia/repo fetch origin production && echo "fetch OK"
```

On GitHub's free plan, private repositories get 2,000 CI minutes a month; each push to `main` uses about 11 (jobs are billed in whole minutes).
