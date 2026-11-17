# GeoServer map services, read-only. GET (and so HEAD) and OPTIONS pass; anything else is 403.
# A query naming WPS or WCS is refused in any letter case ($arg_ matches the name case-insensitively);
# turning WPS off in GeoServer itself is the real fix, this is the second layer.
limit_except GET OPTIONS { deny all; }
if ($arg_service ~* "^\s*(wps|wcs)\s*$") { return 403; }
proxy_pass http://webatlas_geoserver;
include conf.d/proxy-webatlas.inc;
proxy_read_timeout 120s;
