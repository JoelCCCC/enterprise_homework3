"""Django settings for the Acme Enterprise Reporting Service."""

import os
from pathlib import Path
from urllib.parse import urlparse

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.environ.get(
    "DJANGO_SECRET_KEY",
    "dev-reporting-secret-key-change-in-production-64-bytes-minimum",
)
DEBUG = os.environ.get("DJANGO_DEBUG", "false").lower() in ("1", "true", "yes")

ALLOWED_HOSTS = [
    h.strip()
    for h in os.environ.get(
        "DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1,reporting-service,0.0.0.0,testserver"
    ).split(",")
    if h.strip()
]

CSRF_TRUSTED_ORIGINS = [
    o.strip()
    for o in os.environ.get(
        "DJANGO_CSRF_TRUSTED_ORIGINS",
        "http://localhost:8000,http://127.0.0.1:8000,http://localhost:3001,http://localhost:3000",
    ).split(",")
    if o.strip()
]

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "reports.apps.ReportsConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

try:
    import whitenoise  # noqa: F401
    MIDDLEWARE.insert(1, "whitenoise.middleware.WhiteNoiseMiddleware")
except ImportError:
    pass

ROOT_URLCONF = "reporting_project.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
                "reports.context_processors.service_links",
            ],
        },
    },
]

WSGI_APPLICATION = "reporting_project.wsgi.application"
ASGI_APPLICATION = "reporting_project.asgi.application"


def _database_config():
    db_url = os.environ.get("DATABASE_URL", "").strip()
    if db_url.startswith("postgres://") or db_url.startswith("postgresql://"):
        parsed = urlparse(db_url)
        return {
            "default": {
                "ENGINE": "django.db.backends.postgresql",
                "NAME": parsed.path.lstrip("/") or "reporting",
                "USER": parsed.username or "postgres",
                "PASSWORD": parsed.password or "postgres",
                "HOST": parsed.hostname or "localhost",
                "PORT": str(parsed.port or 5432),
                "CONN_MAX_AGE": 60,
            }
        }
    return {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "db.sqlite3",
        }
    }


DATABASES = _database_config()

AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
]

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

LOGIN_URL = "/login/"
LOGIN_REDIRECT_URL = "/"
LOGOUT_REDIRECT_URL = "/login/"

SESSION_COOKIE_HTTPONLY = True
CSRF_COOKIE_HTTPONLY = False
SESSION_COOKIE_SAMESITE = "Lax"

# Upstream Enterprise Services
ECOMMERCE_API_URL = os.environ.get("ECOMMERCE_API_URL", "http://localhost:8081").rstrip("/")
ECOMMERCE_EMAIL = os.environ.get("ECOMMERCE_EMAIL", "admin@shop.local")
ECOMMERCE_PASSWORD = os.environ.get("ECOMMERCE_PASSWORD", "Admin123!")

INVENTORY_API_URL = os.environ.get("INVENTORY_API_URL", "http://localhost:8080").rstrip("/")
INVENTORY_EMAIL = os.environ.get("INVENTORY_EMAIL", "admin@acme.local")
INVENTORY_PASSWORD = os.environ.get("INVENTORY_PASSWORD", "Admin123!")

STOREFRONT_PUBLIC_URL = os.environ.get("STOREFRONT_PUBLIC_URL", "http://localhost:3001").rstrip("/")
INVENTORY_PUBLIC_URL = os.environ.get("INVENTORY_PUBLIC_URL", "http://localhost:3000").rstrip("/")

UPSTREAM_TIMEOUT_SECONDS = float(os.environ.get("UPSTREAM_TIMEOUT_SECONDS", "8"))

REPORTING_ADMIN_USERNAME = os.environ.get("REPORTING_ADMIN_USERNAME", "admin")
REPORTING_ADMIN_EMAIL = os.environ.get("REPORTING_ADMIN_EMAIL", "admin@shop.local")
REPORTING_ADMIN_PASSWORD = os.environ.get("REPORTING_ADMIN_PASSWORD", "Admin123!")
