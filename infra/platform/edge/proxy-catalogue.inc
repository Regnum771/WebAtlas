# To GeoNode for /catalogue/ (default.conf): its nginx directly on the WebATLAS hostname, or its
# sign-in gate for webatlas-catalogue.datasphere.id.vn ($catalogue_mode).
# Host is 127.0.0.1: the gate passes it on, and GeoNode's nginx answers only 127.0.0.1 and its
# HTTP_HOST (any other name gets 444). The public name and scheme travel in X-Forwarded-*, which the
# gate (--reverse-proxy) uses for its redirects; GeoNode takes its public name from HTTPS_HOST at the
# switch-over, not from these. X-Forwarded-For carries
# only the client address nginx resolved (set_real_ip_from).
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host 127.0.0.1;
proxy_set_header X-Forwarded-Host $catalogue_public_host;
proxy_set_header X-Forwarded-Proto https;
proxy_set_header X-Forwarded-Port 443;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Real-IP $remote_addr;
# The gate's session cookie and Keycloak's redirects carry large headers.
proxy_buffer_size 16k;
proxy_buffers 8 16k;
# Catalogue uploads (up to 2 GiB) stream through.
proxy_request_buffering off;
proxy_read_timeout 300s;
proxy_send_timeout 300s;
