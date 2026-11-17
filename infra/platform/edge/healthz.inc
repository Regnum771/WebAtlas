# Answered by nginx itself, not logged (the edge proxy probes often).
access_log off;
default_type text/plain;
add_header Cache-Control "no-store" always;
return 200 "ok\n";
