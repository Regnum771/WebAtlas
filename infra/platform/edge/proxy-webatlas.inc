# To a service on the WebATLAS hostname. The public name and scheme are set here, whatever the
# edge sent, so redirects and generated links are right; X-Forwarded-For carries only the client
# address nginx resolved (set_real_ip_from), never a chain a client could prefix.
proxy_http_version 1.1;
proxy_set_header Connection "";
proxy_set_header Host webatlas.datasphere.id.vn;
proxy_set_header X-Forwarded-Host webatlas.datasphere.id.vn;
proxy_set_header X-Forwarded-Proto https;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-Real-IP $remote_addr;
