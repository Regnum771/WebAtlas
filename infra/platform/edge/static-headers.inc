# The web app's pages and assets. (add_header in a location replaces the server's, so every
# location that serves the app includes this.)
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header X-Frame-Options "SAMEORIGIN" always;
# HSTS, as the API sends it (helmet): browsers keep to HTTPS for this name. Ignored on plain HTTP
# (the LAN address 192.168.88.15:4000), where it cannot take effect.
add_header Strict-Transport-Security "max-age=15552000; includeSubDomains" always;
