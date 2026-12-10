#!/usr/bin/env bash
# Push the day's Ultimate pool (written by Ra Strategies) to the Betspapa API and print the booked codes as JSON.
#
#   /workspace/ultimate/push-pool.sh                 push /workspace/ultimate/pool-latest.json (must be today's, GMT) and wait for the codes
#   /workspace/ultimate/push-pool.sh --dry-run       re-check and plan only; nothing is stored or booked
#   /workspace/ultimate/push-pool.sh --rebook        replace today's unstarted Ultimate codes with a fresh booking
#   /workspace/ultimate/push-pool.sh --status        print today's codes without pushing
#   /workspace/ultimate/push-pool.sh --file PATH     push another pool file (with --dry-run any date is allowed)
#
# Auth: Bearer $ULTIMATE_POOL_TOKEN or $ENGINE_RUN_TOKEN when set in the environment; otherwise the operator login
# from /home/box/secrets/betspapa-admin/{email,password}.txt (read straight from the files by curl, never printed).
# Env: BETSPAPA_API (default https://api.betspapa.com), ULTIMATE_DIR (default /workspace/ultimate).
# Exit codes: 0 codes booked (or dry-run/status ok), 2 no pool for today, 3 auth failed, 4 API error, 5 booked nothing.
set -euo pipefail

API="${BETSPAPA_API:-https://api.betspapa.com}"
DIR="${ULTIMATE_DIR:-/workspace/ultimate}"
SECRETS="${BETSPAPA_ADMIN_SECRETS:-/home/box/secrets/betspapa-admin}"
FILE="$DIR/pool-latest.json"
MODE=push
QUERY="wait=1"
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) MODE=dry; QUERY="dryRun=1" ;;
    --rebook) QUERY="$QUERY&rebook=1" ;;
    --status) MODE=status ;;
    --file) FILE="$2"; shift ;;
    -h|--help) sed -n '2,14p' "$0"; exit 0 ;;
    *) echo "unknown option: $1" >&2; exit 64 ;;
  esac
  shift
done

TODAY="$(date -u +%F)"
WORK="$(mktemp -d)"
chmod 700 "$WORK"
trap 'rm -rf "$WORK"' EXIT
JAR="$WORK/jar"
AUTH=()

login() {
  local token="${ULTIMATE_POOL_TOKEN:-${ENGINE_RUN_TOKEN:-}}"
  if [ -n "$token" ]; then
    printf 'header = "Authorization: Bearer %s"\n' "$token" > "$WORK/auth.cfg"
    chmod 600 "$WORK/auth.cfg"
    AUTH=(-K "$WORK/auth.cfg")
    return 0
  fi
  if [ ! -r "$SECRETS/email.txt" ] || [ ! -r "$SECRETS/password.txt" ]; then
    echo '{"ok":false,"error":"no token in the environment and no operator login files"}'
    exit 3
  fi
  local code
  code="$(curl -sS -o /dev/null -w '%{http_code}' -c "$JAR" -X POST "$API/admin/login" \
    --data-urlencode "email@$SECRETS/email.txt" --data-urlencode "password@$SECRETS/password.txt" --max-time 30)" || code=000
  if [ "$code" != "302" ] && [ "$code" != "303" ] && [ "$code" != "200" ]; then
    echo "{\"ok\":false,\"error\":\"operator login failed (HTTP $code)\"}"
    exit 3
  fi
  grep -q betspapa_admin "$JAR" || { echo '{"ok":false,"error":"operator login returned no session"}'; exit 3; }
  AUTH=(-b "$JAR")
}

summary() {
  jq '{ok: (.ok // true), day, dryRun: (.dryRun // false), stored: (.stored // null), state: (.state // .booking.state // null),
       reason: (.reason // .error // null), usable: (.plan.usable // .booking.usable // null), short: (if .plan then .plan.short elif .booking then .booking.short else null end),
       dropped: (.plan.dropped // null | if . == null then null else length end),
       codes: ((.codes // []) | map({label, code, link, legs, totalOdds, short, highRiskLegs, footballCode, footballLink, footballLegs})),
       planned: (.plan.codes // null | if . == null then null else map({label, legs, totalOdds, highRiskLegs}) end),
       drops: (.plan.dropped // null | if . == null then null else map("#\(.rank) \(.match) [\(.label)]: \(.reason)") end)}'
}

login

if [ "$MODE" = status ]; then
  curl -sS "${AUTH[@]}" --max-time 60 "$API/api/ultimate/status?day=$TODAY" > "$WORK/out.json" || { echo '{"ok":false,"error":"status request failed"}'; exit 4; }
  summary < "$WORK/out.json"
  exit 0
fi

if [ ! -s "$FILE" ]; then
  echo "{\"ok\":false,\"error\":\"no pool file at $FILE\"}"
  exit 2
fi
DATE="$(jq -r '.meta.date // empty' "$FILE" 2>/dev/null || true)"
if [ -z "$DATE" ]; then
  echo "{\"ok\":false,\"error\":\"$FILE is not a pool (no meta.date)\"}"
  exit 2
fi
if [ "$MODE" = push ] && [ "$DATE" != "$TODAY" ]; then
  echo "{\"ok\":false,\"error\":\"pool date $DATE is not today ($TODAY GMT); nothing pushed\"}"
  exit 2
fi

CODE="$(curl -sS "${AUTH[@]}" -o "$WORK/out.json" -w '%{http_code}' --max-time 330 -X POST -H 'Content-Type: application/json' \
  --data-binary "@$FILE" "$API/api/ultimate/pool?$QUERY")" || CODE=000
if [ "$CODE" = "202" ]; then
  # Still booking: poll the status for up to 10 minutes.
  for _ in $(seq 1 20); do
    sleep 30
    curl -sS "${AUTH[@]}" --max-time 60 "$API/api/ultimate/status?day=$TODAY" > "$WORK/out.json" || continue
    state="$(jq -r '.booking.state // ""' "$WORK/out.json")"
    [ "$state" != "booking" ] && break
  done
  CODE=200
fi
if [ "$CODE" != "200" ]; then
  echo "{\"ok\":false,\"http\":\"$CODE\",\"error\":$(jq -c '.error // "API error"' "$WORK/out.json" 2>/dev/null || echo '"API error"')}"
  exit 4
fi
summary < "$WORK/out.json"
if [ "$MODE" = push ] && [ "$(jq '(.codes // []) | length' "$WORK/out.json")" = "0" ]; then exit 5; fi
exit 0
