# ---------------------------------------------------------------------------
# KekeGo unified production image: React (Vite) build + Django + WhiteNoise.
# Single image serves the SPA and /api/v1 on one port (same-origin).
# Coolify runs one container per process: web (gunicorn), worker (celery),
# beat (celery beat) — overriding CMD per service.
# ---------------------------------------------------------------------------

# ---------- Stage 1: frontend build (Node 22) ----------
FROM node:22-slim AS frontend
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY public/ ./public/
COPY src/ ./src/
COPY index.html vite.config.ts tsconfig.json tsconfig.app.json tsconfig.node.json components.json ./

# Baked into the bundle at build time. Empty = same-origin (/api/v1 served by
# this same image), which is the standard Coolify deployment.
ARG VITE_API_BASE_URL=""
ARG VITE_GOOGLE_CLIENT_ID=""
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL \
    VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

RUN npm run build

# ---------- Stage 2: backend (Python 3.13) ----------
FROM python:3.13-slim AS backend
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    DJANGO_SETTINGS_MODULE=config.settings.production

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends curl wget \
    && rm -rf /var/lib/apt/lists/* \
    && adduser --disabled-password --gecos "" appuser

COPY requirements.txt ./
RUN pip install --upgrade pip && pip install -r requirements.txt

COPY manage.py ./
COPY config/ ./config/
COPY apps/ ./apps/
COPY scripts/ ./scripts/
COPY entrypoint.sh /app/entrypoint.sh

# Frontend output from stage 1 (never copy a local dist/ or .env into prod).
COPY --from=frontend /app/dist ./dist

# Collect static assets (admin + WhiteNoise manifest storage) at build time so
# container startup stays fast. Dummy values only: collectstatic never touches
# the database or the real secret, which arrive via Coolify environment.
ARG BUILD_SECRET_KEY=build-only-dummy-key-not-used-at-runtime-0123456789abcdef
ARG BUILD_ALLOWED_HOSTS=build.local
RUN DJANGO_SECRET_KEY=$BUILD_SECRET_KEY \
    DJANGO_ALLOWED_HOSTS=$BUILD_ALLOWED_HOSTS \
    DATABASE_URL=sqlite:///tmp/build.sqlite3 \
    PAYMENT_PROVIDER=manual \
    python manage.py collectstatic --noinput

RUN chown -R appuser:appuser /app
USER appuser

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -f "http://localhost:${PORT:-8000}/api/v1/health/" || exit 1

ENTRYPOINT ["sh", "/app/entrypoint.sh"]
CMD ["sh", "-c", "gunicorn config.wsgi:application --bind \"0.0.0.0:${PORT:-8000}\" --workers 3 --timeout 30"]
