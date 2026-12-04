# Coolify deployment instructions (single image, same-origin)

> Nothing here deploys itself. Every step below is a manual Coolify UI/CLI
> action — no production deploys happen without explicit approval.

## 1. Architecture on Coolify

One Docker image (`Dockerfile` at repo root) runs three processes as three
Coolify services sharing **one environment**:

| Coolify service | Type | Start command override |
|---|---|---|
| `kekego-web` | Application (Dockerfile) | default CMD: gunicorn on `${PORT:-8000}` |
| `kekego-worker` | Application (same image) | `celery -A config worker --loglevel=info` |
| `kekego-beat` | Application (same image) | `celery -A config beat --loglevel=info` |
| `kekego-postgres` | Coolify PostgreSQL 16 | (managed) |
| `kekego-redis` | Coolify Redis 7 | (managed) |

All five join the **same private network**. Only `kekego-web` gets a public
domain. Postgres and Redis have **no public ports**.

`celerybeat-schedule` lives on beat's ephemeral filesystem — run exactly
**one** beat replica (scheduled tasks: metrics/min, reconcile/hourly,
notify-retry/hourly, heartbeat/5min — see `config/celery.py`).

## 2. Databases first

1. Coolify → project → **New Resource → PostgreSQL**, version 16.
   Note the **internal** connection string, e.g.
   `postgres://postgres:PASSWORD@kekego-postgres:5432/postgres`.
2. **New Resource → Redis**, version 7. Note the internal URL, e.g.
   `redis://kekego-redis:6379/0`.
3. On Postgres: enable **persistent storage** (default volume, keep it) and
   **scheduled backups**: daily, off-server (S3-compatible destination),
   7–30 day retention.
4. Load data per `docs/DB_MIGRATION_NEON_TO_COOLIFY.md` (NOT approved yet —
   procedure only).

## 3. Application services

For each of web/worker/beat: **New → Application → Dockerfile**,
repository + branch, **Dockerfile path: `./Dockerfile`** (repo root),
build context: repo root.

- `kekego-web`: keep default CMD. Set **Port** to `8000` (or leave
  `${PORT:-8000}` if Coolify injects `PORT`). Health check:
  **HTTP `GET /api/v1/health/ready/`** expect 200 (checks DB + Redis;
  `/api/v1/health/` is the lighter liveness probe). Attach the public
  **domain** (e.g. `https://kekego.example.com`) — Coolify provisions TLS.
- `kekego-worker`: same image + env, override start command with the worker
  CMD above. No public domain, no health check.
- `kekego-beat`: same image + env, override start command with the beat CMD
  above. One replica. No public domain.

Build arguments (only needed when the API and the bundle live on different
origins — the standard deploy leaves both empty):

| Build arg | Standard value | When to set |
|---|---|---|
| `VITE_API_BASE_URL` | _(empty → same-origin `/api/v1`)_ | split frontend/API origins only |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth client ID or empty | show the "Continue with Google" button |

## 4. Environment variables (all three app services share these)

| Variable | Required | Value |
|---|---|---|
| `DJANGO_SETTINGS_MODULE` | yes | `config.settings.production` |
| `DJANGO_SECRET_KEY` | yes | long random string (≥50 chars, unique per env) |
| `DJANGO_ALLOWED_HOSTS` | yes | `kekego.example.com` (no scheme, comma-separated if more) |
| `DJANGO_DEBUG` | yes | `False` |
| `DATABASE_URL` | yes | Coolify **internal** Postgres URL (private network) |
| `REDIS_URL` | yes | Coolify **internal** Redis URL |
| `REDIS_REQUIRED` | yes | `True` (prod default; readiness fails loudly without Redis) |
| `PAYMENT_PROVIDER` | yes | `manual` (or `paystack` + secrets below) |
| `DJANGO_CSRF_TRUSTED_ORIGINS` | yes | `https://kekego.example.com` (admin + session auth) |
| `DJANGO_ADMIN_URL` | recommended | non-guessable path, e.g. `ops-9f3k/` (default `admin/`) |
| `GOOGLE_OAUTH_CLIENT_ID` | if Google login | must **equal** `VITE_GOOGLE_CLIENT_ID` |
| `GOOGLE_ALLOWED_EMAIL_DOMAIN` | optional | e.g. `campus.edu.ng`, else empty |
| `PAYSTACK_SECRET_KEY` / `PAYSTACK_WEBHOOK_SECRET` | if paystack | from Paystack dashboard |
| `JWT_ACCESS_TOKEN_MINUTES` / `JWT_REFRESH_TOKEN_DAYS` | optional | defaults `60` / `7` |
| `DJANGO_PASSWORD_MIN_LENGTH` | optional | default `10` (matches frontend) |
| `DJANGO_ENABLE_API_DOCS` | optional | default `False` (keep docs hidden in prod) |
| `DJANGO_SECURE_SSL_REDIRECT` | optional | default `True` (Coolify terminates TLS; proxy header already set) |
| `SENTRY_DSN` / `ALERT_WEBHOOK_URL` / `ALERT_EMAILS` | optional | monitoring (best-effort sender, never breaks requests) |

Same-origin note: with the bundle served by Django itself, `CORS_ALLOWED_ORIGINS`
can stay **empty** (no cross-origin browser calls). Only set it if a separate
frontend origin must call the API.

## 5. Deploy order

1. Databases up (private).
2. Deploy `kekego-web` → wait for `/api/v1/health/ready/` → `{"status":"ok"}`.
3. Deploy `kekego-worker`, then `kekego-beat`.
4. Smoke test: register/login, create+join group, driver accept, payment
   settle, admin login at `/<DJANGO_ADMIN_URL>/`, PWA shell at `/`.

## 6. Verification checklist (prod)

- [ ] `GET /api/v1/health/` → `{"status":"ok"}`
- [ ] `GET /api/v1/health/ready/` → `database: ok, redis: ok`
- [ ] `GET /` and `GET /home` → app shell HTML (SPA fallback)
- [ ] `GET /api/v1/nonexistent/` → JSON `NOT_FOUND` envelope (never HTML)
- [ ] `GET /manifest.webmanifest` → `application/manifest+json`
- [ ] `GET /sw.js` → 200 (service worker registers, prompt update banner works)
- [ ] Login + booking + payment flow end-to-end over HTTPS
- [ ] Google sign-in (if enabled) end-to-end
- [ ] Admin reachable only at the non-guessable path
- [ ] Celery: `worker-heartbeat` and `reconcile-payments` tasks firing (logs)

## 7. Rollback

- Database: Neon is kept intact until migration sign-off — flip
  `DATABASE_URL` back to Neon and restart the three app services.
  (Writes made to Coolify in between are lost; prefer forward-fix from a
  Coolify backup when in doubt.)
- App: redeploy the previous image tag in Coolify (keep last-known-good
  tagged per release).
- Writes freeze during any cutover: scale the old app to zero before the
  final delta dump/restore (see migration doc §8).
