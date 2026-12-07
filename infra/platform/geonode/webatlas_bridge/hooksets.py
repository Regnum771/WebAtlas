"""GeoNode's client hookset with resource links that keep the path GeoNode is served under.

geonode_mapstore_client builds every resource and list link as a root-relative string such as
"/catalogue/#/map/39": "/catalogue/" there is GeoNode's own catalogue page, not a path prefix. Served
under FORCE_SCRIPT_NAME (https://webatlas.datasphere.id.vn/catalogue/), that string leads to GeoNode's
home page, which shows nothing for #/map/39; the viewer is at /catalogue/catalogue/#/map/39. Django adds
the prefix to what reverse() builds, but these strings never go through it, so this hookset adds it.

Selected by GEONODE_CLIENT_HOOKSET in webatlas_geonode_settings.py when GeoNode runs under a prefix.
"""

from django.conf import settings
from geonode_mapstore_client.hooksets import MapStoreHookSet

# GeoNode's client page, as the hookset writes it before any prefix.
_CLIENT = "/catalogue/#"


def _prefixed(value):
    prefix = (getattr(settings, "FORCE_SCRIPT_NAME", None) or "").rstrip("/")
    if prefix and isinstance(value, str) and value.startswith(_CLIENT):
        return prefix + value
    return value


def _wrap(name):
    base = getattr(MapStoreHookSet, name)

    def method(self, *args, **kwargs):
        return _prefixed(base(self, *args, **kwargs))

    method.__name__ = name
    method.__doc__ = base.__doc__
    return method


class WebatlasHookSet(MapStoreHookSet):
    """MapStoreHookSet, with FORCE_SCRIPT_NAME in front of every link to GeoNode's client page."""


# Every link-returning method: the *_url ones, get_absolute_url (a resource's detail_url) and the
# redirect after editing metadata. A method that calls another wrapped one gets an already prefixed
# value, which no longer starts with "/catalogue/#", so nothing is prefixed twice.
for _name in dir(MapStoreHookSet):
    if (_name.endswith("_url") or _name in ("get_absolute_url", "metadata_update_redirect")) and callable(
        getattr(MapStoreHookSet, _name)
    ):
        setattr(WebatlasHookSet, _name, _wrap(_name))
