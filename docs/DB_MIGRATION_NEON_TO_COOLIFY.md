# Database migration: Neon PostgreSQL → Coolify PostgreSQL

> STATUS: PROCEDURE ONLY. Do NOT execute against production without explicit
> approval. Neon stays intact until the Coolify database is verified.

## 1. Why this is low-risk

- The backend has **zero Neon-specific code or settings** (verified: no `neon`,
  `pooler`, or `sslmode` strings anywhere in the repo). The connection is a
  plain `DATABASE_URL` parsed by `django-environ`.
- Models use standard Django fields only — **no Postgres-only features**
  (no `ArrayField`, `JSONField`, PostGIS, trigram indexes, or custom
  extensions). A plain `pg_dump` / `pg_restore` round-trips everything.
- `backup_db` (pg_dump custom format, `--no-owner`, `--compress=9`) and
  `restore_db` (pg_restore `--clean --if-exists --no-owner`) already exist.

## 2. Prerequisites

- [ ] PostgreSQL client tools on the operator machine (`pg_dump`, `pg_restore`, `psql`).
- [ ] Coolify project created; PostgreSQL 16 service deployed (matches CI and
      local `postgres:16-alpine`).
- [ ] Internal connection string for the Coolify database, e.g.
      `postgres://USER:PASSWORD@postgres:5432/DBNAME` (private network only).
- [ ] `PGPASSWORD` (Neon) and Coolify DB password available to the operator —
      never committed; pass via environment only.

## 3. Step 0 — fingerprint the source (Neon)

Run against Neon (read-only). Record versions, extensions, and row counts:

```sql
-- version + extensions actually installed
SELECT version();
SELECT extname, extversion FROM pg_extension;

-- row counts per app table (baseline for post-restore verification)
SELECT 'users_user', count(*) FROM users_user
UNION ALL SELECT 'drivers_driverprofile', count(*) FROM drivers_driverprofile
UNION ALL SELECT 'groups_group', count(*) FROM groups_group
UNION ALL SELECT 'groups_groupmember', count(*) FROM groups_groupmember
UNION ALL SELECT 'trips_trip', count(*) FROM trips_trip
UNION ALL SELECT 'trips_triprating', count(*) FROM trips_triprating
UNION ALL SELECT 'payments_payment', count(*) FROM payments_payment
UNION ALL SELECT 'payments_refund', count(*) FROM payments_refund
UNION ALL SELECT 'notifications_notification', count(*) FROM notifications_notification
UNION ALL SELECT 'django_migrations', count(*) FROM django_migrations;
```

Save this output as `migration-baseline.txt` (kept with the backup, off-server).

## 4. Step 1 — clean backup from Neon

```bash
# From the project root, pointed at Neon (use a shell with DATABASE_URL set
# to the NEON connection string, or pass connection flags to pg_dump directly).
export DATABASE_URL="postgres://NEON_USER:NEON_PASSWORD@NEON_HOST:5432/NEON_DB"

# Preferred: custom format (parallel-restoreable, compressed)
pg_dump --format=custom --no-owner --compress=9 \
  --dbname="$DATABASE_URL" \
  --file="backups/neon-pre-cutover-$(date -u +%Y%m%dT%H%M%SZ).dump"

# Sanity: the file must be non-trivial and listable
pg_restore --list "backups/neon-pre-cutover-*.dump" | head -30
ls -la backups/neon-pre-cutover-*.dump
```

Copy the dump **off this machine** (encrypted volume / password manager /
Coolify backup storage). Dumps contain customer data — never commit them
(`backups/` is git-ignored and CI rejects tracked backups).

## 5. Step 2 — prepare the Coolify database

1. In Coolify: create a **PostgreSQL 16** database inside the same project /
   private network as the app. Enable **persistent storage** (default volume)
   and **automated backups** (daily, retained off-server per §8).
2. Note the **internal** hostname Coolify assigns (e.g. `postgres`) — the app
   uses it, never a public host. Keep the database **off the public internet**.
3. Confirm the server version matches the dump source major version:
   `SELECT version();` — both should be PostgreSQL 16.x.

## 6. Step 3 — restore into Coolify (staging slot first if available)

```bash
# Point at the COOLIFY database (internal URL works from any host that can
# reach it; for a first load, a temporary public mapping or a Coolify
# terminal session is fine — remove public access afterwards).
export DATABASE_URL="postgres://COOLIFY_USER:COOLIFY_PASSWORD@COOLIFY_HOST:5432/COOLIFY_DB"

# The app ships a wrapper with identical flags plus confirmation guard:
python manage.py restore_db --input "backups/neon-pre-cutover-<ts>.dump" --yes

# ...or raw pg_restore (equivalent):
pg_restore --exit-on-error --clean --if-exists --no-owner \
  --dbname="$DATABASE_URL" \
  "backups/neon-pre-cutover-<ts>.dump"
```

Notes:

- `--no-owner` avoids role-mismatch errors between Neon and Coolify roles.
- `--clean --if-exists` makes the restore idempotent (re-runnable).
- Sequences (`*_id_seq`) are carried by the custom-format dump; no manual
  `setval` needed — verified in §7.

## 7. Step 4 — verify the Coolify database (all must pass)

```bash
# 1. Migrations: every record applied, none missing
python manage.py showmigrations   # every entry must show [X]

# 2. Django checks against the new database
DJANGO_SETTINGS_MODULE=config.settings.production \
  python manage.py check
```

```sql
-- 3. Row counts must equal migration-baseline.txt EXACTLY (re-run the UNION query from §3)
-- 4. Constraints + sequences sanity
SELECT conname, contype FROM pg_constraint WHERE connamespace = 'public'::regnamespace;
SELECT last_value, is_called FROM users_user_id_seq;  -- must be >= max(id)
```

- [ ] `showmigrations`: all `[X]`, zero unapplied.
- [ ] Row counts match baseline exactly, per table.
- [ ] Constraints present (FKs, unique, checks from `models.py`).
- [ ] Sequences ahead of table maxima (inserts won't collide).
- [ ] App smoke test against Coolify DB: register/login, join group, accept
      trip, payment settle, admin login, PWA shell loads.

Only after every box is ticked may cutover be scheduled.

## 8. Step 5 — cutover (scheduled window, writes frozen)

1. Announce maintenance. **Prevent writes to BOTH production databases**:
   stop/scale-to-zero the old production app (Neon writer) before the final
   delta dump.
2. Take a **final delta dump** from Neon (§4) and restore it over Coolify
   (§6, `--clean` makes this safe to repeat).
3. Re-run the §7 count check (a few tables suffice for the delta).
4. In Coolify, set the app's `DATABASE_URL` to the internal Coolify URL and
   redeploy/restart web + worker + beat.
5. Verify `/api/v1/health/ready/` → `database: ok`, then a live login +
   booking flow.
6. Monitor logs for 30 minutes before declaring success.

## 9. Rollback

- **Neon is left untouched** until the migration is declared successful
  (no deletes, no writes after cutover).
- Rollback = point `DATABASE_URL` back at Neon and restart services.
  Writes made to Coolify between cutover and rollback are lost — reconcile
  from the Coolify backup if a forward-fix is preferred over rollback.

## 10. Ongoing backups (Coolify)

- Coolify scheduled database backups: **daily**, retained **off-server**
  (S3-compatible destination), 7–30 day retention per data policy.
- Additionally, `python manage.py backup_db` remains available for ad-hoc
  pre-deploy snapshots from any host with DB access.

## Exact command reference (copy/paste)

```bash
# Baseline counts (Neon)
psql "$NEON_DATABASE_URL" -c "SELECT 'users_user', count(*) FROM users_user UNION ALL SELECT 'drivers_driverprofile', count(*) FROM drivers_driverprofile UNION ALL SELECT 'groups_group', count(*) FROM groups_group UNION ALL SELECT 'trips_trip', count(*) FROM trips_trip UNION ALL SELECT 'payments_payment', count(*) FROM payments_payment UNION ALL SELECT 'notifications_notification', count(*) FROM notifications_notification;"

# Backup (Neon)
pg_dump --format=custom --no-owner --compress=9 --dbname="$NEON_DATABASE_URL" --file="backups/neon-pre-cutover-$(date -u +%Y%m%dT%H%M%SZ).dump"

# Restore (Coolify)
python manage.py restore_db --input backups/neon-pre-cutover-<ts>.dump --yes

# Verify (Coolify)
python manage.py showmigrations
python manage.py migrate --noinput   # must print "No migrations to apply"
```
