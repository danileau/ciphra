# Operations

This is the day-to-day operations runbook for ciphra in production -
the production deploy at `ciphra.ch`. For local development setup, see
[DEVELOPING.md](DEVELOPING.md). For the security model and threat
boundaries, see [SECURITY_MODEL.md](SECURITY_MODEL.md). For initial VPS
provisioning, see `golive/archive/SECTION1_RUNBOOK.md` (gitignored).

If you arrived here because something is broken, jump to
[Troubleshooting](#troubleshooting).

## Production architecture in one diagram

```
                            Cloudflare
                                │
                       (TLS terminates here,
                        WAF + DDoS + caching)
                                │
                                ▼
                ┌───────────────────────────────┐
                │ Infomaniak VPS                │
                │  Ubuntu 24.04 LTS · Geneva    │
                │                               │
                │  nftables (CF-IPs only)       │
                │   │                           │
                │   ▼                           │
                │  docker-proxy :8443           │
                │   │                           │
                │   ▼                           │
                │  ciphra-nginx                 │
                │   ├─ /api/* → ciphra-api      │
                │   └─ / → ciphra-frontend      │
                │                               │
                │  ciphra-postgres ◄── api      │
                │  ciphra-redis    ◄── api      │
                └───────────────────────────────┘
                                │
                  (nightly age-encrypted dumps)
                                │
                                ▼
                Infomaniak Swiss Backup (S3)
                infomaniak-primary:ciphra-backup/
```

Two systemd units own the stack:

- **`ciphra-data.service`** wraps `golive/docker-compose.data.yml` -
  postgres + redis. Started first; data survives `ciphra-app` restarts.
- **`ciphra-app.service`** wraps `golive/docker-compose.app.yml` -
  nginx + frontend + api. `Requires=ciphra-data.service` so app can
  never start before its data dependencies.

A third pair, **`ciphra-deploy.timer`** → `ciphra-deploy.service`, is the
pull-based deploy watcher (see [Deploying a new version](#deploying-a-new-version)).

The compose files, systemd units, cron scripts and the deploy watcher live in
`golive/`, which is **gitignored**: the operator keeps it on the laptop and
rsyncs it to `/opt/ciphra/golive/`. The VPS copies may carry hot-patches that
never made it back to the laptop, so **diff before you overwrite**
(`rsync -avn --checksum` for a dry run, or `diff` the file you are about to
push). The images themselves (frontend, api, nginx config) are built in-repo
by CI and never rsynced.

## Where state lives

| Kind | Location | Owner |
|---|---|---|
| Postgres data | `/var/lib/ciphra/postgres/` (host bind-mount) | host root |
| Redis | in-memory only (`--save '' --appendonly no`) | container |
| App config | `/opt/ciphra/golive/.env` | ubuntu |
| nginx TLS cert | `/opt/ciphra/golive/secrets/origin.crt` + `.key` | ubuntu |
| age PUBLIC key (in env) | `BACKUP_PUBKEY` in `.env` | ubuntu |
| age PRIVATE key | **never on VPS.** Paper-stashed (2 cards, 2 locations) + on operator's laptop at `~/ciphra-secrets/ciphra-backup.key` (0600) | operator (laptop), bank safe (paper) |
| rclone config (S3 creds) | `~ubuntu/.config/rclone/rclone.conf` | ubuntu |
| Encrypted backups | `infomaniak-primary:ciphra-backup/` (S3) | Infomaniak account |
| Cron log files | `/var/log/ciphra-*.log` | mostly ubuntu, `ciphra-fw.log` root |

## Cron - what fires when

### User crontab (run as `ubuntu`)

Installed once via:
```bash
crontab /opt/ciphra/golive/backup/crontab.example
```

Verify with `crontab -l`.

| Time (UTC) | Job | Log | What it does |
|---|---|---|---|
| `*/5 * * * *` | `backup/healthcheck.sh` | `ciphra-health.log` | Probes nginx `/health` with a CF-Connecting-IP header, pings HC.io `ciphra-liveness` on success. App-stack alive. |
| `*/5 * * * *` | `metrics/vps_pulse.sh` | `ciphra-pulse.log` | Pings HC.io `ciphra-vps-pulse`. Proves the VPS itself reaches the internet - independent of docker/app. |
| `*/15 * * * *` | `metrics/host_metrics.sh` | `ciphra-host.log` | Checks host disk/RAM/load against thresholds. Breach → ntfy push. |
| `0 * * * *` | `metrics/security_threshold.sh` | `ciphra-security.log` | Hourly: spike in LOGIN_FAILED events → ntfy push. |
| `0 2 * * *` | `metrics/metrics.sh` | `ciphra-metrics.log` | Nightly: appends a CSV row of `count(users) | count(docs) | count(audit)`. Eyeballable trend data. |
| `30 2 * * *` | `backup/backup.sh` | `ciphra-backup.log` | Nightly: pg_dump → gzip → age-encrypt → rclone copy → HC.io `ciphra-backup` ping. |
| `30 3 * * *` | `metrics/error_digest.sh` | `ciphra-errors.log` | Nightly: greps last 24h of ciphra-api + ciphra-nginx logs for error patterns → ntfy push if signal. |

### Root crontab (run as `root`)

Installed once via:
```bash
sudo crontab /opt/ciphra/golive/firewall/crontab-root.example
```

Verify with `sudo crontab -l`.

| Time (UTC) | Job | Log | What it does |
|---|---|---|---|
| `0 3 * * 0` | `firewall/cloudflare-only.sh` | `ciphra-fw.log` | Sunday: rewrites nftables CF-IP allow-list. Needs root for `nft`. |

Only one root cron task by design. Anything else that thinks it
needs root should be re-examined first.

## Health monitoring

### HC.io checks

Four checks at https://healthchecks.io/. Email on missed pings.

| Name | UUID source | Period | Grace | What "red" means |
|---|---|---|---|---|
| `ciphra-liveness` | `HEALTHCHECK_URL_LIVENESS` | 5 min | 2 min | App stack down. nginx, api, or postgres unreachable. |
| `ciphra-vps-pulse` | `HEALTHCHECK_URL_VPS_PULSE` | 5 min | 5 min | VPS itself unreachable. Host crash, network outage, kernel panic. |
| `ciphra-backup` | `HEALTHCHECK_URL` | 1 day | 6 hours | Nightly backup failed. Possibly: pg_dump error, age error, rclone upload failed. |
| `ciphra-deploy` | `HEALTHCHECK_URL_DEPLOY` | 5 min | 15 min | **Pull-based CD is dead** - the watcher can't reach GitHub, so a `deploy-<sha>` tag would never ship. Prod keeps serving the old image and every other check stays green. |

Read combinations:

| liveness | pulse | backup | Means |
|---|---|---|---|
| 🟢 | 🟢 | 🟢 | All healthy |
| 🔴 | 🟢 | (any) | App stack broken - `docker ps`, `journalctl -u ciphra-app`, check logs |
| 🔴 | 🔴 | (any) | VPS unreachable - check Infomaniak Manager / provider status |
| 🟢 | 🟢 | 🔴 | Backup pipeline broken - `tail -30 /var/log/ciphra-backup.log` |

`ciphra-deploy` is deliberately read separately from the three above: they
answer "is prod serving?", it answers "can we still ship to prod?". Those are
different questions, and on 2026-09-01 they had different answers for a full
day. Red there is never urgent for users - it is urgent for the next deploy.

### ntfy

A long-random topic at `https://ntfy.sh/<topic>` - value in `NTFY_TOPIC_URL`. Subscribed
on the operator's phone via the ntfy app. Pushes from:

- `metrics/host_metrics.sh` (disk/RAM/load threshold breach, every 15 min)
- `metrics/security_threshold.sh` (LOGIN_FAILED spike, hourly)
- `metrics/error_digest.sh` (server-error count in last 24h, nightly)

If you stop seeing these pushes for >24h: something is wrong with
either ntfy.sh upstream or your cron, regardless of HC.io. Run any
of the scripts manually to test.

## Backup + restore

### What's backed up

The full ciphra postgres database - `users`, `encrypted_documents`,
`family_grants`, `audit_log`. NOT the docker images (they're
rebuildable), NOT the nginx config (lives in `golive/` on laptop +
VPS), NOT the redis state (ephemeral by design).

### The pipeline

```
pg_dump → gzip → age (asymmetric encrypt → BACKUP_PUBKEY)
       → rclone copy → RCLONE_PRIMARY   (infomaniak-primary:ciphra-backup/)
       → rclone copy → RCLONE_SECONDARY (cross-vendor offsite, active 2026-08)
       → curl HEALTHCHECK_URL (HC.io ping)
```

No plaintext touches disk: `pg_dump` streams into a unix pipe.

Retention (Sunday sweep): 90 days on primary, 30 days on secondary. The
cross-vendor offsite secondary is **active** (2026-08) via `RCLONE_SECONDARY` -
the nightly dump lands on both legs, so no single provider holds the only
copy. (`backup.sh` skips the secondary leg silently if the variable is unset.)

### Manual backup (debug / pre-migration sanity)

Run as `ubuntu`, NOT root (rclone config is in ubuntu's home):

```bash
/opt/ciphra/golive/backup/backup.sh
# Expected: 3-5 sec, "backup: ... (N bytes)" + "backup OK"
```

Then verify:

```bash
rclone ls infomaniak-primary:ciphra-backup/ | tail -3
```

### Quarterly restore drill

A backup you've never restored from is not a backup. Run this every
3 months (calendar reminder) and any time the prod stack changes
materially.

This should run on a separate machine (operator's laptop preferred)
so it tests the cold-recovery path - "VPS is gone, I have only the
paper key + the Infomaniak login".

```bash
# 1. Throwaway postgres (not the dev one)
docker run --rm -d --name ciphra-restore-test \
  -e POSTGRES_USER=ciphra -e POSTGRES_PASSWORD=test \
  -e POSTGRES_DB=ciphra -p 55432:5432 postgres:15-alpine
sleep 3

# 2. Pull last backup
mkdir -p /tmp/ciphra-restore-drill && cd /tmp/ciphra-restore-drill
rclone copy infomaniak-primary:ciphra-backup/ . --max-age 24h

# 3. Restore. Use whichever age private key path applies - laptop file
#    for routine drills, paper-into-temp-file for full cold drills (see
#    project_age_key_rotation_runbook.md §"Restore from a pre-rotation backup").
LATEST=$(ls -1t *.sql.gz.age | head -1)
age --decrypt -i ~/ciphra-secrets/ciphra-backup.key "$LATEST" \
  | gunzip \
  | docker exec -i ciphra-restore-test psql -U ciphra -d ciphra

# 4. Verify
docker exec ciphra-restore-test psql -U ciphra -d ciphra -c "
SELECT 'users' AS tbl, COUNT(*) FROM users
UNION ALL SELECT 'docs', COUNT(*) FROM encrypted_documents
UNION ALL SELECT 'family', COUNT(*) FROM family_grants
UNION ALL SELECT 'audit', COUNT(*) FROM audit_log;
"
# Expected: 4 tables, counts consistent with current prod state.

# 5. Cleanup
docker rm -f ciphra-restore-test
cd /tmp && rm -rf ciphra-restore-drill
```

**Acceptance:** 4 tables exist, counts are plausible for current
state. If you want to fully validate Zero-Knowledge: pick a document
ciphertext (`SELECT encrypted_data FROM encrypted_documents LIMIT 1`) -
you should see opaque base64-looking blob, not JSON.

If the drill fails at any step, escalate the failed step (don't
just retry). Common failure modes:

- `rclone copy` fails → S3 creds expired / rotated → re-config rclone
- `age --decrypt` fails → wrong private key → check `--identity` flag and key file
- `psql` errors → backup partial corruption → try previous day's backup

## Secret hygiene

### Inventory

| Secret | Where it lives | Rotation cadence |
|---|---|---|
| age private key | Paper (2 cards, 2 locations) + laptop file 0600 | Semi-annual (Jan 1 + Jul 1) + trigger-based |
| Infomaniak S3 access + secret | rclone config on VPS + restore-machine | When suspected leak |
| Cloudflare origin cert + key | nginx container bind-mount | Cert auto-rotates per CF; 15-year expiry by default |
| `SECRET_KEY` (JWT signing) | `.env` on VPS | Annual hygiene rotation (invalidates all sessions - schedule with notice) |
| Postgres password | `.env` on VPS | Only on suspected leak (changing requires restart + DB user re-auth) |
| ntfy topic URL | `.env` on VPS | When suspected leak (anyone with topic can send/spam) |

### age key rotation

Full runbook: `memory/project_age_key_rotation_runbook.md` (operator
personal memory). Summary:

1. Generate new keypair INTO A FILE (`age-keygen -pq -o file`), never stdout.
   `-pq` makes a hybrid post-quantum key (ML-KEM-768 + X25519, recipient
   starts `age1pq1`; age >= 1.4 makes it the default); it needs age >= 1.3
   on BOTH the laptop and the VPS
   (`age --version`). A classical X25519 recipient lets anyone who copies a
   backup today open it once a quantum computer exists - the backups sit
   offsite for up to 90 days. `docs/SECURITY_MODEL.md` -> Post-quantum
   readiness promises PQ backups since the 2026-12-06 rotation - never go
   back to a classical key. A restore machine also needs age >= 1.3.
   The public key is ~1960 chars: move it as a file (`age-keygen -y key >
   key.pub`, scp), never by pasting. `backup.sh` pins PATH to
   /usr/local/bin first and preflights the key, because cron would
   otherwise pick Ubuntu's age 1.1.1, which cannot encrypt to `age1pq1`.
2. Tighten perms (`chmod 600`)
3. Extract pubkey: `grep "public key" newfile` (NEVER `cat`/`head` the whole file)
4. Paper-stash new private on NEW cards, destroy OLD paper, update rotation log
5. Shred old keyfile on disk
6. Update `BACKUP_PUBKEY` in VPS `.env`
7. Manual backup to validate

NEVER `cat`/`head`/`Read` a keyfile that contains the private. Use
`grep "public key"` or equivalent extractors. The private leak can
never be undone - see `memory/feedback_never_print_secret_files.md`.

### S3 credentials rotation

When the rclone config secret needs replacing:

```bash
# 1. In Infomaniak Manager UI, generate new S3 access+secret pair
# 2. Update rclone config on VPS:
rclone config
#    → e (edit) → infomaniak-primary → re-enter access + secret
# 3. Smoke:
rclone ls infomaniak-primary:ciphra-backup/ | tail -3
# 4. Manual backup:
/opt/ciphra/golive/backup/backup.sh
# 5. In Infomaniak Manager UI, REVOKE the old credentials
```

Same dance for any operator laptop that has a restore-config.

## Disaster recovery

### "The VPS is gone"

The hard case: Infomaniak issues, ransomware, anything. Recovery time
~2-4 hours including DNS propagation.

1. Provision new Ubuntu 24.04 VPS (Infomaniak or any provider). Follow
   `golive/archive/SECTION1_RUNBOOK.md` for the VPS hardening steps.
2. Install docker + rclone + age.
3. Push the `golive/` tree from your laptop:
   `rsync -av ~/work/ciphra/golive/ <new-user>@<new-vps>:/opt/ciphra/golive/`
4. Create `/opt/ciphra/golive/.env` from `.env.example` with secrets
   from your password manager / Infomaniak / HC.io UIs.
5. Configure rclone on the new VPS with the S3 creds.
6. Restore: same as the quarterly drill but pointing at the new VPS
   instead of throwaway docker.
7. Start systemd units: `sudo systemctl start ciphra-data ciphra-app`.
8. Verify `https://<vps-public-ip>:8443/health` works (with `--resolve`
   + CF-Connecting-IP header - see healthcheck.sh).
9. Update DNS A/AAAA records at Cloudflare to point at new VPS IP.
   Propagation: ~5 min with CF.
10. Re-install crontabs (user + root).
11. Wait ~10 min, verify HC.io pings restored.

### "The laptop is gone"

Less hard but real - operator laptop is the single point for:
- age private key on disk
- rclone restore-machine config
- `golive/` canonical tree

Recovery:
1. Get a new machine.
2. Clone the ciphra repo (`golive/` is gitignored, so reconstruct it
   from the laptop backup OR from `/opt/ciphra/golive/` on the prod
   VPS via rsync).
3. Reconstruct `ciphra-secrets/ciphra-backup.key` from paper:
   ```bash
   mkdir -p ~/ciphra-secrets && chmod 700 ~/ciphra-secrets
   nano ~/ciphra-secrets/ciphra-backup.key
   # Paste the AGE-SECRET-KEY-... line from the paper card
   chmod 600 ~/ciphra-secrets/ciphra-backup.key
   ```
4. Run a restore drill to verify recovery actually works before
   moving on. Don't trust paper-copy integrity until you've seen a
   decrypt succeed.

### "I forgot the age private key" / paper destroyed

There is no recovery. The Zero-Knowledge model means even the
operator cannot decrypt backups without the key. Past backups are
permanently opaque. The running stack still works - current state in
postgres is unaffected - but past snapshots are gone forever.

This is why we do paper-stash to 2 locations and quarterly drills.

## Deploying a new version

Since 2026-06-12 CI builds and publishes **all three** images on every
merge to `main`: `ghcr.io/danileau/ciphra-{frontend,api,nginx}` tagged
with the release **`X.Y.Z`** (from the root `VERSION` file) + the 7-char
commit SHA + `latest` (`.github/workflows/release-images.yml`). The
`X.Y.Z` tag is the human-readable release name; the `<sha>` tag is what
the CD trigger below selects (`CIPHRA_TAG=<sha>`). Images are
**cosign-signed** (keyless via GitHub OIDC, logged to Rekor); the docs
staging for `/docs` is encoded in the workflow. Build sources are all
in-repo (`frontend/Dockerfile.prod`, `nginx/`); the old `golive/` copies
are fail-loud stubs. Config changes flow through PR + CI, not rsync.

**Versioning is enforced, not conventional** (`docs/VERSIONING.md`): the
`version-guard` CI job blocks a merge whose `VERSION` isn't valid SemVer,
disagrees with `package.json`, or lacks a dated `CHANGELOG.md` section, and a
feat/fix PR that carries no `changelog.d/` fragment; and the
`version` job in `release-images.yml` fails the build on an invalid
`VERSION`, so no image is ever published without a standardized `X.Y.Z`
tag. Users read what shipped at **`/docs → Changelog`** (pending fragments show
under *Unreleased*) and in `CHANGELOG.md`.

The workflows:
- `ci.yml` - PR + main gates, all four required by `main-protection`:
  `version-guard` (SemVer + changelog + fragment guard), `frontend`
  (svelte-check → build → vitest, build-first so `built-css-guard` sees the
  artifact), `api` (pytest in the dev image against a throwaway Postgres, then
  a Trivy scan of the prod image), `trivy` (fs scan of the repo).
  `scripts/resolve-pydeps.sh` first writes the gitignored
  `ci-pydeps/requirements.txt`: `api/requirements*.txt` are `>=` floors that
  `trivy fs` cannot read, so without it the scan saw no Python packages.
- `release-images.yml` - on merge to main: validate `VERSION` → buildx +
  sign + push (tags `X.Y.Z` + `<sha>` + `latest`).
- `release-tag.yml` - **manual only** (Actions → *Release tag* → *Run
  workflow*, or `gh workflow run release-tag.yml --ref main` once the release
  PR has merged). Creates the annotated **`vX.Y.Z` git tag** and publishes the
  GitHub release, with that version's `CHANGELOG.md` section as the body.
  Takes an optional version + commit, so it also backfills a release that
  shipped before it existed. Idempotent, and never writes to a branch (a tag is
  not a branch push, so `main-protection` is untouched). It used to fire on any
  merge that moved `VERSION`; that was removed 2026-08-30 - cutting a release
  is a decision, not a side effect. See `docs/VERSIONING.md`.
- `security-scan.yml` - daily Trivy of the repo + the images prod **runs**
  (the newest `deploy-*` tag, resolved like the VPS does - not `:latest`,
  which can be an undeployed build); the repo leg runs
  `scripts/resolve-pydeps.sh` first, like `ci.yml`. Trivy is pinned to the same version as
  the PR gate in `ci.yml`; bump all four `version:` lines together. Red pushes
  ntfy via `scripts/scan-alert.sh` with the packages, versions and CVEs:
  high priority when it turns red, default while it stays red, one recovery
  ping, silence while green. Until 2026-10-26 red only meant a GitHub email,
  and the scan stayed red for ~24 days.
- `security-monitor.yml` - daily deterministic drift check of the LIVE
  prod edge (`scripts/security-monitor.sh`): CSP shape, HSTS+preload, the
  security headers, no framework leak, and - with `CF_API_TOKEN` +
  `CF_ZONE_ID` secrets - the Cloudflare TLS mode. Red = a control drifted
  on prod; pushes ntfy when `NTFY_TOPIC_URL` is set. Complements Trivy
  (which sees deps/images, not the running edge).
  **Cloudflare challenges it:** the runner is a datacenter IP, so Bot Fight
  challenges it and the edge-header leg reports INCONCLUSIVE (not a red - it
  will not assess the challenge page's headers as ciphra's). That is an
  **accepted state** (decided 2026-08-23, [`backlog.md`](backlog.md) →
  Decided): Free-plan Bot Fight cannot be skipped reliably, the header config
  is CI-guarded, and the TLS-mode leg runs independently.
- `security-digest.yml` - weekly (Mon 06:00 UTC) consolidated posture
  summary (`scripts/security-digest.sh`): aggregates the latest
  `security-scan` + `security-monitor` conclusions and the open-Dependabot
  count into one 🟢/🟡/🔴 ntfy message. A report + **heartbeat**, not a gate -
  the green weekly push is how you tell "all clear" apart from "a monitor
  died". The daily jobs stay the blocking red alerts.
- `auto-patch.yml` - **lane 1**, nightly 02:40 UTC. Rebuilds the live commit
  on current OS packages and deploys it when that alone fixes a HIGH/CRITICAL
  CVE. See [Automatic patching](#automatic-patching-lanes-1-and-2).
- `dependabot-auto-merge.yml` - **lane 2**. Approves Dependabot PRs whose
  biggest bump is a semver patch and sets them to auto-merge once the required
  checks pass. See [Automatic patching](#automatic-patching-lanes-1-and-2).

New code reaches prod only through an operator deploy (the wizard). The one
exception is lane 1, which redeploys the SAME commit with patched OS packages.
CI never touches the VPS, and the VPS holds no GitHub credentials: lane 1
only pushes a tag, which the VPS then checks.

### Automatic patching (lanes 1 and 2)

Since 2026-12-05. Before that every red scan cost the operator a PR, a
release, a tag, the wizard and a manual scan, and almost all of them were OS
libraries that a plain rebuild fixed.

**Lane 1 - OS packages, fully automatic** (`.github/workflows/auto-patch.yml`):

1. Resolve the live tag like the VPS does (newest `deploy-*`) and Trivy-scan
   its three images.
2. If no live image has a fixable HIGH/CRITICAL finding in an **OS package**,
   stop. npm and Python findings are not fixed by a rebuild and go to lane 2
   or a PR.
3. Rebuild **the live commit** through `release-images.yml` (so the images
   carry the release signature the VPS demands), tagged `<sha7>-p<UTC stamp>`.
   The api's Python set is pinned to the live image (the build replaces
   `api/requirements.txt` with its exact versions), and npm installs from the
   lockfile, so the
   rebuild changes OS packages and nothing else. `:<sha>`, `:X.Y.Z` and
   `:latest` are never moved.
4. Scan the rebuilt images. `scripts/patch-gate.mjs` allows the deploy only
   when the rebuild **fixes at least one live finding and introduces none**
   (tested by `scripts/test-patch-gate.sh` in CI).
5. Verify the signatures with the VPS's exact cosign identity, re-check that
   the live tag did not move during the run, then push the annotated tag
   `deploy-<sha7>-p<stamp>`.
6. The VPS deploys it like any tag (pull, verify, restart, health check,
   auto-rollback, ntfy "ciphra auto-patch OK"). `ciphra-autodeploy`
   additionally **refuses a patch tag whose commit is not the live one**, and
   after a patch fails its health check it **pauses patching of that commit**
   until the next wizard deploy (`/var/lib/ciphra/patch-blocked`).

ntfy tells you each night it acts: "deploying" with what it fixes and what is
still open, "not deploying" when the gate refused (high priority: something
needs a human), or "FAILED". A night with nothing to fix is silent; the
04:20 scan then stays green.

**Lane 2 - dependency patches, auto-merged** (`.github/workflows/dependabot-auto-merge.yml`):
a Dependabot PR whose biggest bump is a **semver patch** is approved by the
workflow and set to auto-merge (squash). GitHub merges it only once
version-guard, frontend, api and trivy pass. Minor and major bumps wait for a
human; `dependabot.yml` keeps patches and minors in separate groups so one
minor doesn't hold the patches back. A merge produces signed images but does
**not** deploy: lane-2 fixes reach prod with your next wizard deploy.

One-time repo settings lane 2 needs (operator): Settings → Actions → General →
**"Allow GitHub Actions to create and approve pull requests"** (off until
2026-12-05), and Settings → General → "Allow auto-merge" (already on).

**Operating it:**

- *Arming lane 1*: it pushes deploy tags only while the repo variable
  `AUTO_PATCH_ENABLED` is `true` (Settings → Secrets and variables → Actions →
  Variables). Unset or anything else = every run is a dry run. Set it only on
  a VPS whose `ciphra-autodeploy` has the patch-tag checks (2026-12-05+).

- *Pause lane 1*: disable the **Auto-patch** workflow (Actions → Auto-patch →
  ⋯ → Disable). *Pause lane 2*: disable **Dependabot auto-merge**.
- *Run lane 1 now*: `gh workflow run auto-patch.yml --ref main`, with
  `-f dry-run=true` to build, scan and gate without tagging. With nothing to
  patch the run stops after the live scan; add `-f force-build=true` to
  exercise the build, signing and gate path anyway (the gate then refuses,
  since the rebuild fixes nothing).
- *Undo a patch*: the wizard's `r`, same commit. That redeploys the original
  `:<sha>` images and lifts a patch pause.
- *After "auto-patch FAILED health check"*: prod is already rolled back. The
  newest `deploy-*` tag is now the failed patch, so `security-scan.yml` and
  the wizard's "currently deployed" line describe the patch, not what runs,
  until you deploy with the wizard. Read `journalctl -u ciphra-deploy` and
  `docker logs` for the patched images before redeploying.
- In the wizard, a patched live commit shows as `auto-patched: images
  <sha>-p<stamp>`. Rollback rows are per commit; patch tags fold into theirs.

### Standard deploy (pull-based CD, since 2026-06-12)

The VPS watches the repo for `deploy-<7sha>` tags
(`ciphra-deploy.timer`, every 3 min → `golive/deploy/ciphra-autodeploy`,
root: it must restart systemd units - the documented second root task).

**Deploy with the wizard** (`scripts/deploy-wizard.sh`, since 2026-07-25) -
the single entry point from the laptop:

```bash
./scripts/deploy-wizard.sh
```

It checks your GitHub permission (repo **write** = operator; read-only
collaborators get a view-only run), lists the deployable commits on
`origin/main` annotated with their `release-images` signing status / whether
they're already deployed / which is **LIVE**, recommends the newest signed
commit not yet shipped (or says "up to date"), and on confirm does the
tag → push → health-poll itself. It only offers commits that are on
`origin/main` **and** have a green, signed `release-images` build. Choose
`r` for rollback / redeploy. `-n <N>` widens the candidate window.

Before the confirm it also says whether the commit is **in a release**
(`scripts/release-state.sh`, 2026-09-20): it warns when the commit still
carries `changelog.d/` fragments no release has compiled, and when its
`VERSION` has no `vX.Y.Z` tag - which is how v1.4.0 stayed untagged for three
days with every `compare/v1.4.0…` link in the user-facing changelog dead.
Neither blocks the deploy; shipping ahead of a release is a legitimate choice,
doing it without noticing is not. On a clean release it prints nothing and goes
straight to the y/N (before #252, 2026-11-12, it exited silently at exactly
that point).

Under the hood it's still just a tag push. The wizard is the supported path -
do not hand over a raw `git tag` + `git push`; the lightweight-tag version of it
is what made rollbacks silently no-op (see below). Only if the wizard itself
cannot run, the break-glass equivalent is:

```bash
git fetch origin main
git tag -m "deploy <sha>" deploy-<sha> <sha>   # -m ⇒ ANNOTATED (see below)
git push origin deploy-<sha>
```

> **Deploy tags must be annotated.** The VPS selects the live deploy with
> `git tag --sort=-creatordate`. For a *lightweight* tag, `creatordate` is
> the tagged **commit's** date - so a rollback tag on an older commit sorts
> *below* the current one and the VPS never picks it (rollback silently
> no-ops). An **annotated** tag (`git tag -m …`) carries its own tagger
> date → newest-pushed always wins. The wizard does this for you.

Within ~3 minutes the VPS: pulls all three images → **digest-pinned
cosign verification** (unsigned/foreign images are refused - a tag
alone cannot deploy anything the pipeline didn't sign) → `.env` bump →
restart → health check. ntfy reports start / OK / BLOCKED / FAILED.
**On a failed health check it rolls back automatically** to the
previous registry+tag and says so.

During the container swap Cloudflare can briefly answer **523** (origin
unreachable) - that is the restart, not a failure; judge the deploy by the
ntfy result and `/health` a minute later.

Rollback by hand = `r` in the wizard, or push a fresh **annotated** deploy
tag for the previous SHA (delete the existing `deploy-<sha>` first so it can
be recreated with a new timestamp). Watch a deploy live:
`journalctl -u ciphra-deploy -f`.

**Rollback and the database schema.** A release that adds a column migrates the
database before it serves traffic, so a rollback puts the *previous* image on
the *newer* schema. That is a supported state as long as the migration was
additive: the old code never selects the column, and the API logs a warning
saying the database is ahead. `curl -s https://ciphra.ch/health` shows both
numbers - `schema` (what the database is at) and `app_schema` (what the running
image knows); the mismatch is the confirmation. If the API instead **refuses to
start** with a schema message, the failed release carried a migration marked
incompatible: roll *forward* to a fixed build, or restore the database from the
backup taken before that release. Do not try to hand-edit the schema back.
`docs/VERSIONING.md` has the ledger and what `compatible` means.

### CDN caching - `/sw.js` must not be edge-cached

`/sw.js` is the service-worker update mechanism. On the first prod deploy
(2026-06-13) a new worker was served STALE for hours: Cloudflare edge-cached
`/sw.js`, and CF's **Browser Cache TTL** (set to 4h) was silently rewriting the
client `Cache-Control` to `max-age=14400`, overriding the origin. Two fixes,
both required and both now in place:

- **Origin** (`nginx/ciphra.conf`): `location = /sw.js { … expires -1; }` →
  `Cache-Control: no-cache`. (Uses `expires`, not `add_header`, so the inherited
  CSP/HSTS headers survive.)
- **Cloudflare**: Browser Cache TTL → **"Respect Existing Headers"** (Caching →
  Configuration). Otherwise CF's TTL overrides the origin no matter what nginx
  sends. CF respects `immutable`, so the hashed `/_app/immutable/*` assets are
  unaffected either way.

After any deploy, sanity-check: `curl -sI 'https://ciphra.ch/sw.js?x=1' | grep -i
cache-control` should be `no-cache`. Do **not** read deploy freshness off
`/sw.js` any more: since SvelteKit 3 / adapter-node 6 (1.5.3) it carries no
`last-modified`, and its `etag` is a content hash that only changes when
`static/sw.js` does. `/_app/version.json` changes every build - see
[Post-deploy smoke](#post-deploy-smoke). A leftover stale edge entry shows as
`cf-cache-status: HIT`; clear it with Caching → Purge Custom URL → `/sw.js`.

### Fallback: manual ghcr pull

One-time setup: in `/opt/ciphra/golive/.env` set
`CIPHRA_REGISTRY=ghcr.io/danileau`. The ghcr packages are PUBLIC
(repo is open source, images contain no secrets - .env stays on the
VPS), so pulls need no token; authenticity comes from the cosign
verify step below, not from registry auth. If the packages are ever
made private: fine-grained PAT, packages:read on this repo only,
6-month expiry bundled into the semi-annual key-rotation ritual -
do NOT build token-refresh machinery for a read-only pull credential.

```bash
# 1. note the merge SHA from the GitHub PR (7 chars), then on the VPS:
docker pull ghcr.io/danileau/ciphra-frontend:<sha>
docker pull ghcr.io/danileau/ciphra-api:<sha>
docker pull ghcr.io/danileau/ciphra-nginx:<sha>

# 2. verify the signatures (cosign binary: one-time install; helper
#    script from golive/deploy). Pins "built by the release workflow
#    of danileau/ciphra on main" against the EXACT PULLED DIGEST -
#    immune to tag re-pointing. Do NOT skip-on-red.
ciphra-verify ghcr.io/danileau/ciphra-frontend:<sha>
ciphra-verify ghcr.io/danileau/ciphra-api:<sha>
ciphra-verify ghcr.io/danileau/ciphra-nginx:<sha>

# 3. bump + restart (keep commands SHORT - long pastes split):
sed -i "s|^CIPHRA_TAG=.*|CIPHRA_TAG=<sha>|" /opt/ciphra/golive/.env
sudo systemctl restart ciphra-app
docker ps --format 'table {{.Names}}\t{{.Status}}'
```

Rollback: previous SHA in `CIPHRA_TAG` + restart (old images stay on
disk).

### Fallback deploy (build on VPS)

The pre-CI path, kept working on purpose. The prod Dockerfile lives
in-repo at `frontend/Dockerfile.prod`:

```bash
cd /opt/ciphra/src && git pull --ff-only
# Stage the docs FIRST - the build context does not contain them (launch
# lesson: v0.1.0 shipped an empty /docs). Same list as release-images.yml.
rm -rf frontend/_docs-src && mkdir frontend/_docs-src
cp -r docs README.md SECURITY.md CHANGELOG.md changelog.d frontend/_docs-src/
docker build --network=host -f frontend/Dockerfile.prod \
  -t local/ciphra-frontend:<tag> frontend/
```

A locally built image is unsigned, so `ciphra-autodeploy` would refuse it;
this path bypasses the watcher entirely. The compose file reads all three
images as `${CIPHRA_REGISTRY}/ciphra-<name>:${CIPHRA_TAG}`, so pointing
`.env` at `local` + `<tag>` needs api and nginx built (`api/Dockerfile`
target `prod`, `nginx/Dockerfile.prod`) or re-tagged under the same name, then
`sudo systemctl restart ciphra-app`.

### Post-deploy smoke

Public reads only - fine to run from the laptop. First the edge:

```bash
curl -s https://ciphra.ch/health            # {"status":"healthy","schema":10,"app_schema":10}
curl -s https://ciphra.ch/_app/version.json # changes on every build - compare with before
curl -sI 'https://ciphra.ch/sw.js?x=1' | grep -i cache-control   # no-cache
curl -sI https://ciphra.ch/ | grep -iE '^HTTP|strict-transport|content-security|x-content-type'
```

Static files answer **405** to anything but GET/HEAD (adapter-node 6), so probe
them with `-I` or a plain GET, not `-X POST`.

Then the app, in a browser - it is client-rendered behind the auth gate, so
curl only sees the shell (the SSR `<head>` carries titles + canonical since
#235, the body does not):

```bash
cd frontend && PLAYWRIGHT_NO_WEBSERVER=1 PLAYWRIGHT_BASE_URL=https://ciphra.ch \
  npx playwright test e2e/prod-smoke.spec.ts
```

## Common ops tasks

### Service restart

```bash
# Restart just the app plane (api/nginx/frontend) - data persists
sudo systemctl restart ciphra-app

# Restart the data plane (postgres + redis). Stops the app plane too
# via the Requires= chain. Use only when needed.
sudo systemctl restart ciphra-data
```

### Check container health

```bash
docker ps
# All containers should show "Up X (healthy)" or "Up X". "Restarting"
# or "Exited" = problem.

docker stats --no-stream
# CPU + memory. RAM usage should stay well below the VPS's total.
```

### Read logs

```bash
# Cron logs - usually silent (success means no output)
tail -f /var/log/ciphra-health.log    # if it has lines, healthcheck is failing
tail -f /var/log/ciphra-backup.log    # full backup output

# Container logs - actual app behavior
docker logs ciphra-api --tail=50
docker logs ciphra-nginx --tail=50
docker logs ciphra-frontend --tail=50

# Systemd
journalctl -u ciphra-app --since "1 hour ago"
journalctl -u ciphra-data --since "1 hour ago"
```

### Database access

```bash
# Read-only console
docker exec -it ciphra-postgres psql -U ciphra -d ciphra

# Or one-off query
docker exec ciphra-postgres psql -U ciphra -d ciphra -c "
SELECT COUNT(*) FROM users;
"
```

### Manual admin promote

```bash
docker exec ciphra-postgres psql -U ciphra -d ciphra -c "
UPDATE users SET is_admin = TRUE WHERE username = 'YOUR_USERNAME';
"
```

The API reads `is_admin` from the database on every request, so the
server-side grant is immediate; the app only learns the flag at login, so the
user logs out + back in to see the admin surface.

### Check cron is firing

```bash
# Should show "ALIVE" + recent timestamp from logs
crontab -l | head -3
ls -la /var/log/ciphra-*.log

# Did pulse fire recently?
tail -3 /var/log/ciphra-pulse.log   # may be empty (success = silent)
# Better: check HC.io dashboard
```

If a cron job is broken: `grep "$(date -u +%Y-%m-%d)" /var/log/syslog
| grep CRON` will show what cron tried to run and any errors.

## Troubleshooting

### `ciphra-liveness` is red

Check in order:
1. `docker ps` - are all containers up?
2. `docker logs ciphra-nginx --tail=20` - recent errors?
3. `tail -20 /var/log/ciphra-health.log` - what's the script saying?
4. Manual probe:
   ```bash
   curl -k -H "CF-Connecting-IP: 127.0.0.1" \
     --resolve "ciphra.ch:8443:127.0.0.1" \
     "https://ciphra.ch:8443/health"
   # Expected: {"status":"healthy","schema":10,"app_schema":10}
   # `schema` > `app_schema` means a rollback left an older image on a newer
   # (additive) schema - supported, see §Deploying → Rollback and the schema.
   ```
5. If healthy here but cron still failing: env var problem in cron context. Verify
   `.env` is readable by `ubuntu` and contains `HEALTHCHECK_URL_LIVENESS`.

### `ciphra-vps-pulse` is red

The VPS can't reach the internet. Check Infomaniak status page. If
the VPS is reachable via SSH but pulse is red, the VPS has egress
network broken - check provider firewall.

### `ciphra-backup` is red

```bash
tail -30 /var/log/ciphra-backup.log
```

Common:
- `rclone copy` failed → S3 creds, network, bucket permissions
- `pg_dump` failed → DB connection (is postgres up?)
- `age --recipient` failed → BACKUP_PUBKEY malformed in `.env`
- `backup.sh` not finding `.env` → file permission or path issue

### `ciphra-deploy` is red (auto-deploy stopped)

Prod is fine; the watcher isn't. Nothing will ship until this clears.

```bash
journalctl -t ciphra-deploy --since '6 hours ago'   # every attempt, incl. throttled ones
journalctl -u ciphra-deploy --since '1 hour ago'
```

The journal carries git's real error. Reproduce it in the unit's own context -
`sudo` keeps `HOME=/home/ubuntu` while the unit sets `HOME=/root`, so a fetch
can work by hand and fail under systemd:

```bash
sudo env HOME=/root GIT_TERMINAL_PROMPT=0 \
  git -c safe.directory=/opt/ciphra/src -c credential.helper= \
  -C /opt/ciphra/src fetch --ipv4 --tags --force origin </dev/null; echo "exit=$?"
```

`GIT_TERMINAL_PROMPT=0` and `</dev/null` matter: a prompting git otherwise eats
your next pasted line as a username. **A credential prompt here is not an auth
problem** - the clone is anonymous against a public repo and the box holds no
GitHub credential by design. git retries with authentication when it receives a
200 whose body it cannot parse, so "could not read Username" means *the response
was malformed*, not *access was denied*. Check the transport before the
credentials: `git -c http.version=HTTP/1.1 …` and `git -c protocol.version=0 …`
isolate it, and `/var/log/apt/history.log` says whether a library moved
underneath you. The watcher pins HTTP/1.1 for exactly this reason (2026-09-01).

### Rate limits (where a 429/503 comes from)

Two layers. **nginx** (`nginx/ciphra.conf`, per client IP after
`real_ip_header CF-Connecting-IP`) rejects when a zone overflows. The status
depends on the zone:

| Zone | Rate | Location (burst) | Refusal |
|---|---|---|---|
| `api_login` | 10 r/m | `/api/(login\|register\|recover\|change-password)` (burst 5) | 503 |
| `api_batch` | 120 r/m | `= /api/documents/batch` (burst 20) | 503 |
| `api_general` | 120 r/m | `/api/` (burst 20) | 503 |
| `assets` | 1200 r/m | `/_app/immutable/` (burst 200) | 429 |
| `public` | 300 r/m | `/` (burst 50) | 429 |

The page zones answer **429** since #265 (1.5.6), via `limit_req_status 429`.
Before that every zone used nginx's default 503, so a scanner tripping
`public` showed up in the nightly error digest as a burst of 5xx (see
[the digest section below](#the-nightly-error-digest-shows-a-5xx-spike)).
The `/api/` zones keep **503 on purpose**: the login and signup forms read
any 429 as "account locked for 15 minutes", which would be wrong for a
per-IP edge limit, and the offline outbox already retries both codes. Do
not add `limit_req_status` to an `/api/` block;
`frontend/src/lib/nginx-scanner-sink.test.ts` fails CI if you do.

**flask-limiter** in the API (Redis-backed, survives app restarts) answers
**429** per route, on top of the per-account login lockout.

`assets` exists since #247 (1.5.3): a cold load after a deploy fetches dozens
of hashed chunks at once, which used to exhaust the `public` budget - blank
page, 503s on `/_app/immutable/*` (today it would be 429s). If that symptom
comes back, look at this zone first.

### The nightly error digest shows a 5xx spike

`metrics/error_digest.sh` counts API `ERROR`/`Traceback` lines and every nginx
access-log line with a 5xx status. Before suspecting the app, work out who
caused the lines:

1. **Group by client IP first, not by user agent.** On 2026-11-23 the digest
   reported 133 lines that looked like `Claude-SearchBot` traffic. All of
   them came from one IP that spoofed a different crawler UA on each request
   (Claude-SearchBot, Googlebot, ...) while it swept for config files. The UA
   in a log line proves nothing.
2. **Look for nginx's own refusals.** A `503` with a small fixed body size
   (`503 190`) on an `/api/` path is a `limit_req` refusal from nginx, not an
   app error. On the page zones that is now a 429 and is no longer counted.
3. **Check what the paths are.** Probe paths (`.env`, `.next/`, `env.json`,
   `swagger.json`, `/actuator`, ...) belong in the 444 sink in
   `nginx/ciphra.conf`. Add new families there, keep the list tight, and run
   `npm test` in `frontend/`: `nginx-scanner-sink.test.ts` checks that no sink
   rule matches a real route under `src/routes` or a file under `static/`, and
   that the listed probes are sunk.

A sunk probe is logged by nginx as `444` (not a 5xx, so the digest ignores
it). Cloudflare sees the origin close the connection and shows it as **520** in
its analytics. That is expected and is not an outage.

### The security scan is red

`security-scan.yml` scans the images of the newest `deploy-*` tag, so a fix
counts only once it is **deployed**. A merge alone rebuilds the images but
leaves the scan red. What fixes what:

- **OS library CVEs** (openssl, libxml2, krb5, zstd, ...) in any image:
  **lane 1 does this on its own** the night after the fix reaches
  Alpine/Debian ([Automatic patching](#automatic-patching-lanes-1-and-2)).
  If the scan is still red on an OS package the morning after, read that
  night's Auto-patch run: it says whether the gate refused or the build
  failed. Manual route: every Dockerfile runs `apk upgrade` /
  `apt-get upgrade` behind a `CACHEBUST` build arg, so any merge plus a
  wizard deploy picks up the patched packages without a file change.
- **The `nginx` package itself**: bump the base tag in `nginx/Dockerfile.prod`
  (`FROM nginx:1.30.x-alpine`). The nginx.org apk repository is removed after
  the base image is built, so `apk upgrade` cannot move nginx. Dependabot
  proposes nginx patch bumps only; moving to a new minor (an odd minor is
  the mainline branch) is a manual decision.
- **Node.js**: Trivy does **not** fingerprint the `node` binary in the
  frontend image, so a Node security release never turns the scan red. Read
  the Node security release notes (nodejs.org/en/blog) when patching and
  bump the pinned `node:24.x.y-alpine` in both stages of
  `frontend/Dockerfile.prod`.
- **Python packages**: `api/requirements.txt` carries `>=` floors, so a fresh
  build from main already installs the newest release; deploy it with the
  wizard. Lane 1 deliberately does NOT do this: it pins the live Python set,
  so new Python code never ships unattended. Raise a floor only to keep a
  vulnerable version from ever being installed again.
- **npm packages**: the lockfile is the source. A patch-level Dependabot PR
  merges itself (lane 2); a minor/major one, or a transitive pin in
  `overrides`, needs a PR you merge. Either way it reaches prod with the next
  wizard deploy.
  If several Dependabot PRs are open and each fails only `trivy`, bundle the
  bumps into one PR: the PR gate scans the whole lockfile, so each single
  bump stays red on the CVEs the others fix (2026-10, #225).

Confirm locally before you open the PR: build the image with
`docker build --network=host` and run
`trivy image --severity HIGH,CRITICAL <image>`. After the deploy, run
`gh workflow run security-scan.yml --ref main` instead of waiting a day.

### Rate-limiter doesn't seem to work

Check redis is reachable from api:

```bash
docker exec ciphra-redis redis-cli ping
# Expected: PONG

docker exec ciphra-redis redis-cli keys '*' | head -5
# Should show LIMITS:LIMITER/<ip>/<route>/...
```

If keys all start with `LIMITS:LIMITER/172.18.0.1/...`: nginx is
not forwarding the real client IP. Check
`set_real_ip_from 172.16.0.0/12` is in `nginx/ciphra.conf`. See
`memory/feedback_nftables_redirect_localhost.md` for full context.

### A container won't start

```bash
docker logs <container-name> --tail=50
sudo systemctl status ciphra-app
sudo journalctl -u ciphra-app --since "5 min ago" --no-pager
```

For the frontend specifically: adapter-node reads `ORIGIN` at runtime and
refuses to start unless it is a **single valid URL**.
`golive/docker-compose.app.yml` sets `ORIGIN: ${FRONTEND_ORIGIN:-https://ciphra.ch}` -
deliberately not `CORS_ORIGINS`, which is a comma-separated list for Flask.
A list there (or a bad `FRONTEND_ORIGIN`) = a crash-looping `ciphra-frontend`.

For api specifically: if logs show `relation "users" does not exist`,
`init_db()` wasn't called. Check that `api/entrypoint.sh` is the
container CMD (not direct gunicorn). See
`memory/project_launch_complete.md` for the history.

## Track 3 P0 hardening (2026-06-20)

Closed before broader announcement. 3.1 ships in code; **3.2 + 3.3 are
operator actions** (Cloudflare dashboard / VPS file).

### 3.1 - CSP: script-src `'unsafe-inline'` dropped ✅ (code)

CSP is now emitted by **SvelteKit per-response** (`frontend/vite.config.ts`
→ `kitConfig.csp`, mode `hash`), not by nginx. `script-src` no longer allows
`'unsafe-inline'`: SvelteKit hashes its own inline hydration bootstrap, and
the two `src/app.html` author scripts (dark-mode pre-paint init + SW
registration) are pinned by sha256 hash. `style-src` KEEPS `'unsafe-inline'`
(~970 dynamic inline `style=""` attributes can't be hashed). The nginx CSP
`add_header` was removed from `nginx/ciphra.conf` - **do not re-add it** (a
second CSP header would intersect with SvelteKit's, and the per-build script
hashes only live in the app).

- Guard: `frontend/src/app-html-csp.test.ts` fails CI if either app.html
  inline script is edited without updating its hash in `vite.config.ts`.
- **Deploy:** ships with the normal frontend build + deploy. After deploy,
  verify in a real browser on prod:
  - Network → document response `content-security-policy` header: `script-src`
    has `'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com` plus
    three `'sha256-…'` and **no** `'unsafe-inline'`.
  - Console: **zero** CSP violations; page hydrates, dark mode applies with no
    white flash, SW registers, the Cloudflare beacon loads.
  - A violation = a missing hash → add it to `kit.csp.directives['script-src']`.

### 3.2 - Cloudflare WAF rate-limit on `/api/login` (operator, ~15 min)

Edge-throttle login bruteforce before it reaches origin (origin already has
flask-limiter + per-account lockout + the nginx `api_login` zone - this is
defense-in-depth, so the edge rule can be coarse).

⚠️ ciphra.ch is on the Cloudflare **Free** plan. Free rate limiting is capped
at a **10-second** window, **IP** counting, and the builder exposes **no HTTP
method field**. That's fine: `/api/login` only accepts POST (a GET just
404/405s), so match the path alone - no method filter needed. (1-min/1-hr
windows + method-aware matching + longer block durations require CF **Pro**.)

Cloudflare dashboard → **ciphra.ch** → Security → WAF → **Rate limiting rules**
→ Create:
- Name: `ciphra-login-ratelimit`
- Match: `URI Path` **contains** `/api/login` (covers `/api/login` + `/api/login/init`)
- Rate: **10** requests per **10 seconds**, characteristic **IP**
- Action: **Block** (Free block/mitigation duration ≈ 10 s)

A legit login is ~2 requests (init + login), so 10/10 s leaves wide headroom
while stopping scripted hammering.

Verify: `for i in $(seq 1 15); do curl -s -o /dev/null -w "%{http_code}\n" -X POST https://ciphra.ch/api/login -H 'content-type: application/json' -d '{}'; done` → the first ~10 return 400/401, then 429/403 once the edge rule trips.

### 3.3 - Logrotate for `/var/log/ciphra-*.log` (operator, ~15 min)

Config is versioned at `scripts/ciphra.logrotate`. Install on the VPS:

```
sudo cp scripts/ciphra.logrotate /etc/logrotate.d/ciphra
sudo chown root:root /etc/logrotate.d/ciphra && sudo chmod 644 /etc/logrotate.d/ciphra
sudo logrotate --debug /etc/logrotate.d/ciphra    # dry-run; changes nothing
```

Weekly × 4 ≈ 30-day retention, gzip after week 1, `copytruncate` so the cron
writers keep appending across a rotation.

## Future work

These are known gaps in the production posture. Not blocking 10-15
migrants but should close before broader rollout (Inselspital
announcement / Verbände).

- ✅ **CSP migration to SvelteKit hash mode (done 2026-06-20)** - `script-src`
  `'unsafe-inline'` dropped. See the "Track 3 P0 hardening" section above (3.1).
- ✅ **Offsite backup secondary (done 2026-08)** - cross-vendor secondary
  active via `RCLONE_SECONDARY` in `.env`; the nightly dump lands on both
  legs. No longer Infomaniak-only.
- ✅ **Logrotate (config shipped 2026-06-20)** - `scripts/ciphra.logrotate`;
  operator install steps in the "Track 3 P0 hardening" section above (3.3).
- **Calendar-driven age key rotation reminder** - currently manual.
  Add an entry to a calendar (or cron itself, sending ntfy on
  Dec 15 and Jun 15).
- ✅ **Scanner edge-blocking (done 2026-06-12)** - Cloudflare Bot Fight
  Mode + a custom WAF rule block `*.php` / dotfile / CMS probe paths at
  the edge (403). Origin-side companion: the nginx 444 sink in
  `nginx/ciphra.conf`, extended in #265 (1.5.6) to framework build dirs
  (`.next/`, `.nuxt/`, ...), config/secret JSON (`env.json`,
  `swagger.json`, ...), bundler configs, `.prisma`, `/actuator` and
  similar, and guarded by `nginx-scanner-sink.test.ts` (see
  [the digest section](#the-nightly-error-digest-shows-a-5xx-spike)). Login bruteforce is still bounded by
  flask-limiter + per-account lockout + the nginx `api_login` zone. The
  dedicated CF rate-limit rule on `/api/login` is now spec'd as an operator
  step - see "Track 3 P0 hardening" above (3.2).

## Operator memory references

These live in the operator's personal memory at
`~/.claude/projects/-home-danileau-work-ciphra/memory/`, NOT in the
repo. They capture lessons + runbooks beyond what's in committed docs.

- `project_launch_complete.md` - top-level launch status
- `project_redis_ratelimit_architecture.md` - redis design rationale
- `project_age_key_rotation_runbook.md` - full rotation procedure
- `project_session_handoff_20260608_evening.md` - Track 1 setup notes
- `feedback_never_print_secret_files.md` - mechanical guard for secrets
- `feedback_nftables_redirect_localhost.md` - why nginx binds 0.0.0.0
- `feedback_infomaniak_hypervisor_firewall.md` - VPS port-22 default
- `feedback_docker_build_ipv6.md` - `--network=host` trick for builds
- `feedback_golive_rsync_drift.md` - laptop is canonical; diff the VPS copy
  before overwriting (it may carry hot-patches)
