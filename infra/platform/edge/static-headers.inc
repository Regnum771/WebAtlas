# The web app's pages and assets. (add_header in a location replaces the server's, so every
# location that serves the app includes this.)
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header X-Frame-Options "SAMEORIGIN" always;
