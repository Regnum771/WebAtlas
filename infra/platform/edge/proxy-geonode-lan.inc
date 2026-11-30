# To GeoNode's nginx (127.0.0.1:18000) for the LAN listener on 4001 (default.conf). Host is 127.0.0.1,
# a name GeoNode's nginx always answers; it then gives Django its own address (HTTP_HOST:HTTP_PORT in
# docker-compose.server.yml). X-Forwarded-For carries only the client address nginx resolved.
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host 127.0.0.1;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Real-IP $remote_addr;
proxy_buffer_size 16k;
proxy_buffers 8 16k;
# Catalogue uploads (up to 2 GiB) stream through.
proxy_request_buffering off;
proxy_read_timeout 300s;
proxy_send_timeout 300s;
