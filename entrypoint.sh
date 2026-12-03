#!/bin/sh
# Unified container entrypoint: wait for PostgreSQL, run migrations, then
# hand off to the container CMD (web / celery worker / celery beat).
# Static assets are collected at image build time; nothing secret is baked in.
set -e

echo "Waiting for PostgreSQL to become available..."
until python -c "
import os, sys
import psycopg
database_url = os.environ.get('DATABASE_URL', '').strip()
try:
    if database_url:
        # Coolify internal DATABASE_URL (private network, no public exposure).
        # Append ?sslmode=require to DATABASE_URL only if the server enforces TLS.
        psycopg.connect(database_url).close()
    else:
        psycopg.connect(
            host=os.environ.get('DATABASE_HOST', 'db'),
            port=os.environ.get('DATABASE_PORT', '5432'),
            user=os.environ.get('DATABASE_USER', 'campus_keke'),
            password=os.environ.get('DATABASE_PASSWORD', ''),
            dbname=os.environ.get('DATABASE_NAME', 'campus_keke'),
        ).close()
    sys.exit(0)
except Exception:
    sys.exit(1)
"; do
    echo "  still waiting for PostgreSQL..."
    sleep 2
done
echo "PostgreSQL is up."

echo "Applying database migrations..."
python manage.py migrate --noinput

exec "$@"
