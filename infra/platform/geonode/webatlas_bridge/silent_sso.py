"""Silent single sign-on for GeoNode: sign in once anywhere (WebATLAS, GeoNode, Dagster), signed in here.

An anonymous page view is sent, at most once every few minutes per browser session, through Keycloak
with prompt=none. With a Keycloak session (the user signed in on WebATLAS or Dagster), Keycloak answers
at once with a code and allauth signs the user in, back on the same page. Without one, Keycloak answers
error=login_required, and `callback` returns to the page as it was, still anonymous; nothing is shown.

Only real page loads are bounced: the browser says so with Sec-Fetch-Dest: document. Clients that keep
no cookies (curl, crawlers, the WebATLAS API's health probe) send no such header, so they never loop.
Enabled by WEBATLAS_SILENT_SSO=True (webatlas_geonode_settings.py adds the middleware).
"""
import time
from urllib.parse import urlencode

from django.shortcuts import redirect
from django.urls import resolve, reverse
from django.utils.http import url_has_allowed_host_and_scheme

PROVIDER = "geonode_openid_connect"
INTERVAL_S = 300

SESSION_AT = "wa_sso_silent_at"
SESSION_PENDING = "wa_sso_silent"
SESSION_NEXT = "wa_sso_next"

# Paths inside GeoNode (prefix removed) that are never a page to sign in on: sign-in itself, APIs,
# files, OGC services, the admin (its own sign-in page), the bridge.
SKIP = (
    "/account/", "/static/", "/uploaded/", "/api/", "/gs/", "/geoserver/", "/proxy/", "/o/",
    "/webatlas-bridge/", "/i18n/", "/admin/", "/catalogue/csw", "/csw", "/h_keywords_api", "/favicon",
)


def _is_page_load(request) -> bool:
    return (
        request.method == "GET"
        and request.headers.get("Sec-Fetch-Dest") == "document"
        and request.headers.get("Sec-Fetch-Mode") == "navigate"
        and not request.headers.get("X-Requested-With")
    )


class SilentSsoMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        user = getattr(request, "user", None)
        if (
            user is not None
            and not user.is_authenticated
            and _is_page_load(request)
            and not request.path_info.startswith(SKIP)
            and time.time() - request.session.get(SESSION_AT, 0) > INTERVAL_S
        ):
            here = request.get_full_path()  # with GeoNode's prefix (FORCE_SCRIPT_NAME)
            request.session[SESSION_AT] = time.time()
            request.session[SESSION_PENDING] = True
            request.session[SESSION_NEXT] = here
            query = urlencode({"process": "login", "next": here, "auth_params": "prompt=none"})
            return redirect(f"{reverse(PROVIDER + '_login')}?{query}")
        return self.get_response(request)


def callback(request):
    """allauth's callback for the provider, except that a silent attempt's refusal returns quietly."""
    silent = request.session.pop(SESSION_PENDING, False)
    back = request.session.pop(SESSION_NEXT, None)
    if silent and request.GET.get("error"):
        if not back or not url_has_allowed_host_and_scheme(back, allowed_hosts={request.get_host()}):
            back = reverse("home")
        return redirect(back)
    # GeoNode's own URL module does not contain this wrapper, so this finds allauth's view.
    return resolve(request.path_info, urlconf="geonode.urls").func(request)
