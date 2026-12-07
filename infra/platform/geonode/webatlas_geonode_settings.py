"""GeoNode settings for the WebATLAS platform: GeoNode's own, plus Keycloak as the sign-in provider.

GeoNode ships OIDC presets for Google and Azure only, so the provider is defined here. The browser
goes to Keycloak's public address; the token and user-info calls use the in-network one.
"""

import os

from geonode.settings import *  # noqa: F401,F403
from geonode.settings import SOCIALACCOUNT_GROUP_ROLE_MAPPER, SOCIALACCOUNT_OIDC_PROVIDER

_PUBLIC = os.environ["KEYCLOAK_PUBLIC_REALM_URL"].rstrip("/")
_INTERNAL = os.environ["KEYCLOAK_INTERNAL_REALM_URL"].rstrip("/")

SOCIALACCOUNT_PROVIDERS = {
    SOCIALACCOUNT_OIDC_PROVIDER: {
        "NAME": "Đăng nhập một lần",
        "SCOPE": ["openid", "email", "profile"],
        "AUTH_PARAMS": {},
        "COMMON_FIELDS": {"email": "email", "first_name": "given_name", "last_name": "family_name"},
        "UID_FIELD": "sub",
        "GROUP_ROLE_MAPPER_CLASS": SOCIALACCOUNT_GROUP_ROLE_MAPPER,
        "AUTHORIZE_URL": f"{_PUBLIC}/protocol/openid-connect/auth",
        "ACCESS_TOKEN_URL": f"{_INTERNAL}/protocol/openid-connect/token",
        "PROFILE_URL": f"{_INTERNAL}/protocol/openid-connect/userinfo",
        "ID_TOKEN_ISSUER": _PUBLIC,
        "OAUTH_PKCE_ENABLED": True,
    }
}

# Vietnamese first. Set here, not through the LANGUAGES variable: geonode.settings narrows that
# variable to MapStore's five default languages, and Vietnamese is not one of them, although both
# GeoNode and its MapStore client ship it (gn-/ms-translations/data.vi-VN.json).
LANGUAGE_CODE = "vi-vn"
LANGUAGES = (("vi-vn", "Tiếng Việt"), ("en-us", "English"))

# Signing out is one act across the platform. Signing out of GeoNode lands on WebATLAS with
# ?dang-xuat=1, which ends the WebATLAS and Keycloak sessions too (session.store.tsx). Signing out of
# WebATLAS returns from Keycloak through /account/logout/?next=/ (OIDC_POST_LOGOUT_REDIRECT_URI of the
# API), which ends GeoNode's session on a plain GET and goes on to `next`, so the two never loop.
ACCOUNT_LOGOUT_REDIRECT_URL = os.environ.get("WEBATLAS_WEB_URL", "").rstrip("/") + "/?dang-xuat=1"
ACCOUNT_LOGOUT_ON_GET = True

# The WebATLAS bridge (webatlas_bridge/): registers worker-published coverages as datasets and lists
# resources for the catalogue sync, behind a shared bearer token. Its URL module includes GeoNode's.
INSTALLED_APPS += ("webatlas_bridge",)  # noqa: F405
ROOT_URLCONF = "webatlas_bridge.urls"
WEBATLAS_BRIDGE_TOKEN = os.environ["WEBATLAS_BRIDGE_TOKEN"]
# Live-check hook only (X-Webatlas-Bridge-Fail header); never set it outside a test run.
WEBATLAS_BRIDGE_TEST_HOOKS = os.environ.get("WEBATLAS_BRIDGE_TEST_HOOKS", "0") == "1"

# The WebATLAS look (K7): template overrides in webatlas_bridge/templates. They must come before
# geonode_mapstore_client's own folder, which that app puts first in its ready(); WebatlasBridgeConfig.ready()
# (apps.py) runs later and moves this one ahead. The generated stylesheet (packages/theme/generated/geonode,
# mounted at /usr/src/webatlas/theme) is inlined by the wa_theme_css tag. The context processor gives the
# header its WebATLAS and Dagster addresses.
WEBATLAS_TEMPLATE_DIRS = ["/usr/src/webatlas/webatlas_bridge/templates"]
TEMPLATES[0]["OPTIONS"]["context_processors"] += ["webatlas_bridge.context_processors.webatlas"]  # noqa: F405

# Moderation (GeoNode's advanced workflow): a new resource stays unpublished and unapproved, seen by
# its owner and group managers only, until a manager or admin approves and publishes it.
RESOURCE_PUBLISHING = True
ADMIN_MODERATE_UPLOADS = True

# GeoNode's /proxy/ fetches only from PROXY_ALLOWED_HOSTS and the hosts of registered remote services.
# GeoNode's defaults also let through ANY host whose URL contains a "needle" (ows, wms, wfs,
# getcapabilities...), which made it an open relay for anonymous visitors (docs/09 S-23). No needles:
# a remote server is reached through the proxy once it is registered as a service.
# geonode_mapstore_client adds its needles back when it starts: webatlas_bridge/apps.py empties them last.
PROXY_ALLOWED_PARAMS_NEEDLES = ()
PROXY_ALLOWED_PATH_NEEDLES = ()

# GeoNode under a path of the WebATLAS hostname: https://webatlas.datasphere.id.vn/catalogue/ (the
# edge strips /catalogue before GeoNode's nginx; FORCE_SCRIPT_NAME puts it back into every URL Django
# makes). Only when SITEURL is HTTPS, so a local or SSH-tunnel stack keeps plain HTTP and the root.
# TLS ends at the edge proxy; GeoNode's nginx (HTTPS_HOST) then tells Django the request was HTTPS,
# and only that nginx reaches Django, so the header can be believed.
if SITEURL.startswith("https://"):  # noqa: F405
    from urllib.parse import urlsplit as _urlsplit

    _SITE = _urlsplit(SITEURL)  # noqa: F405
    _PREFIX = FORCE_SCRIPT_NAME.rstrip("/")  # noqa: F405  ("" or "/catalogue")
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    CSRF_TRUSTED_ORIGINS = [f"{_SITE.scheme}://{_SITE.netloc}"]
    ACCOUNT_DEFAULT_HTTP_PROTOCOL = "https"
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
    # GeoNode's own STATIC_URL turns "/catalogue" into "//catalogue/static/" (a host named catalogue).
    STATIC_URL = f"{_PREFIX}/static/"
    MEDIA_URL = f"{_PREFIX}/uploaded/"
    LOCAL_MEDIA_URL = MEDIA_URL
    # GeoNode's cookies stay under its path: the WebATLAS app on the same host never receives them.
    SESSION_COOKIE_PATH = f"{_PREFIX}/"
    CSRF_COOKIE_PATH = f"{_PREFIX}/"
    LANGUAGE_COOKIE_PATH = f"{_PREFIX}/"
    # Signing in goes straight to Keycloak (the realm's one session), no provider button.
    LOGIN_URL = f"{_PREFIX}/account/{SOCIALACCOUNT_OIDC_PROVIDER}/login/"
    SOCIALACCOUNT_LOGIN_ON_GET = True
    # Resource links (a map's "view", the section lists) keep the prefix: webatlas_bridge/hooksets.py.
    if _PREFIX:
        GEONODE_CLIENT_HOOKSET = "webatlas_bridge.hooksets.WebatlasHookSet"

# Silent single sign-on (webatlas_bridge/silent_sso.py): an anonymous page view checks Keycloak with
# prompt=none, so a user signed in on WebATLAS or Dagster is signed in here without a click.
if os.environ.get("WEBATLAS_SILENT_SSO", "False") == "True":
    MIDDLEWARE = (*MIDDLEWARE, "webatlas_bridge.silent_sso.SilentSsoMiddleware")  # noqa: F405
