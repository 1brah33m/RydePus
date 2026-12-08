"""Test settings used by pytest (see ``pytest.ini``).

Default: in-memory SQLite, Celery eager, no external services required.

PostgreSQL opt-in: set ``TEST_USE_POSTGRES=1`` together with the standard
``DATABASE_URL`` (or ``DATABASE_HOST``/``DATABASE_NAME``/...) variables to run
the suite — including the ``concurrency``-marked row-locking tests — against an
isolated PostgreSQL database. Opt-in is deliberately explicit so a developer's
local ``.env`` can never reroute tests: without the flag, SQLite is always
used. Django's test runner creates a separate ``test_<name>`` database and
destroys it afterwards, so production data is never touched; CI uses dummy
credentials (see ``.github/workflows/ci.yml``).
"""

from .base import resolve_databases
from .development import *  # noqa: F401, F403
from .development import BASE_DIR, env

if env.bool("TEST_USE_POSTGRES", default=False):
    _postgres_config = resolve_databases()
    if _postgres_config is None:
        from django.core.exceptions import ImproperlyConfigured

        raise ImproperlyConfigured(
            "TEST_USE_POSTGRES=1 requires a PostgreSQL database: set DATABASE_URL or "
            "DATABASE_HOST/DATABASE_NAME/DATABASE_USER/DATABASE_PASSWORD."
        )
    DATABASES = _postgres_config
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": ":memory:",
        }
    }

CELERY_TASK_ALWAYS_EAGER = True

REST_FRAMEWORK["DEFAULT_THROTTLE_RATES"] = {"anon": "10000/minute", "user": "10000/minute"}

# No external payment provider during tests.
PAYMENT_PROVIDER = "manual"

# Django's default PBKDF2 hasher (720k iterations) costs ~10s per password
# check on this machine, which makes the suite hang. MD5 is fine for tests.
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]

EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"

# Keep test output quiet.
LOGGING["root"]["level"] = "WARNING"
LOGGING["loggers"]["campus_keke"]["level"] = "WARNING"
LOGGING["loggers"]["campus_keke.request"]["level"] = "ERROR"
LOGGING["loggers"]["campus_keke.monitor"]["level"] = "ERROR"

REDIS_REQUIRED = False

# Literal marker so linters/IDEs do not think the import is unused.
_ = (BASE_DIR, env)
