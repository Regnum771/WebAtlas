# Sourced by the ops scripts next to it. notify "<subject>" "<body>" appends the message to
# ~/webatlas-data/logs/ops.log and, when ~/webatlas-data/ops.env (mode 600, outside Git) names a
# channel, sends it there:
#
#   ALERT_WEBHOOK_URL=https://...       # Slack, Google Chat, Mattermost or Discord incoming webhook
#   TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=...
#
# With neither set, the log is the only record. Messages never carry secrets.

OPS_ENV=${OPS_ENV:-$HOME/webatlas-data/ops.env}
# shellcheck disable=SC1090
[ -f "$OPS_ENV" ] && . "$OPS_ENV"
OPS_LOG=${OPS_LOG:-$HOME/webatlas-data/logs/ops.log}
mkdir -p "$(dirname "$OPS_LOG")"

notify() {
  local subject=$1 body=${2:-} text
  text="[WebATLAS $(hostname -s)] $subject"
  [ -n "$body" ] && text="$text"$'\n'"$body"
  printf '%s %s\n%s\n' "$(date -u +%FT%TZ)" "$subject" "$body" >> "$OPS_LOG"
  if [ -n "${ALERT_WEBHOOK_URL:-}" ]; then
    # "text" for Slack, Google Chat and Mattermost, "content" (at most 2000 characters) for Discord.
    python3 -c 'import json,sys; t=sys.argv[1]; print(json.dumps({"text": t, "content": t[:1900]}))' "$text" |
      curl -fsS -m 15 -o /dev/null -H 'Content-Type: application/json' --data-binary @- "$ALERT_WEBHOOK_URL" ||
      echo "$(date -u +%FT%TZ) notify: the webhook refused the message" >> "$OPS_LOG"
  fi
  if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_CHAT_ID:-}" ]; then
    curl -fsS -m 15 -o /dev/null --data-urlencode "chat_id=$TELEGRAM_CHAT_ID" --data-urlencode "text=$text" \
      "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/sendMessage" ||
      echo "$(date -u +%FT%TZ) notify: Telegram refused the message" >> "$OPS_LOG"
  fi
  return 0
}
