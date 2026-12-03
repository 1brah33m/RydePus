from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path

from config import views as spa_views
from config.views import HealthView, ReadinessView

handler404 = "config.views.api_404"
handler403 = "config.views.api_403"
handler500 = "config.views.api_500"

urlpatterns = [
    # Admin path is configurable via DJANGO_ADMIN_URL so production can hide it
    # at a non-guessable route (default: admin/).
    path(f"{settings.ADMIN_URL}/", admin.site.urls),
    # API v1
    path("api/v1/auth/", include("apps.users.urls")),
    path("api/v1/drivers/", include("apps.drivers.urls")),
    path("api/v1/groups/", include("apps.groups.urls")),
    path("api/v1/trips/", include("apps.trips.urls")),
    path("api/v1/payments/", include("apps.payments.urls")),
    path("api/v1/notifications/", include("apps.notifications.urls")),
    path("api/v1/health/", HealthView.as_view(), name="health"),
    path("api/v1/health/ready/", ReadinessView.as_view(), name="readiness"),
]

# API documentation is opt-in via DJANGO_ENABLE_API_DOCS (default: dev only)
# so a misconfigured deployment never leaks the schema or admin-style docs.
if getattr(settings, "ENABLE_API_DOCS", False):
    # Importing this module registers the JWT security scheme with drf-spectacular.
    from drf_spectacular.views import (
        SpectacularAPIView,
        SpectacularRedocView,
        SpectacularSwaggerView,
    )

    import config.spectacular  # noqa: F401

    urlpatterns += [
        path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
        path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
        path("api/redoc/", SpectacularRedocView.as_view(url_name="schema"), name="redoc"),
    ]

# SPA fallback LAST: WhiteNoise serves /static/* and dist root files (manifest,
# service worker, /assets/*, /pwa/*) before URL resolution, and the patterns
# above own /api/*, admin and docs. Anything left is a client-side route
# (/, /home, /driver, ...) and gets dist/index.html. Unmatched /api/* paths
# get the JSON 404 envelope from the view, never HTML.
urlpatterns += [re_path(r"^.*$", spa_views.spa_fallback, name="spa-fallback")]
