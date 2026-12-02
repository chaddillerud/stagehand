#!/bin/sh
set -eu

: "${STAGEHAND_USERNAME:?Missing username}"
: "${STAGEHAND_PASSWORD:?Missing password}"
: "${MONGO_URL:?Missing MongoDB connection}"

mkdir -p /app/backend/audio_files /run/nginx

HASH=$(printf '%s\n' "$STAGEHAND_PASSWORD" | openssl passwd -apr1 -stdin)

printf '%s:%s\n' "$STAGEHAND_USERNAME" "$HASH" > /etc/nginx/.htpasswd

chmod 644 /etc/nginx/.htpasswd

exec /usr/bin/supervisord -c /etc/supervisor/supervisord.conf
