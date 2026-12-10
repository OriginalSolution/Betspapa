#!/usr/bin/env bash
# Alerts heartbeat. Exit 0 healthy, 1 alerts are blind or unreliable, 2 API unreachable.
# Reads the public /api/health push check (no login). Run it from a routine every 10 minutes and
# tell the owner when it exits non-zero twice in a row.
set -u
API="${BETSPAPA_API:-https://api.betspapa.com}"
out="$(curl -sS -m 30 "$API/api/health")" || { echo '{"ok":false,"error":"health unreachable"}'; exit 2; }
printf '%s' "$out" | python3 -c '
import json, sys
d = json.load(sys.stdin)
c = next((x for x in d.get("checks", []) if x.get("id") == "push"), None)
ok = bool(c and c.get("ok")) and d.get("push") is True
print(json.dumps({"ok": ok, "push": d.get("push"), "message": (c or {}).get("message", "no push check")}))
sys.exit(0 if ok else 1)
'
