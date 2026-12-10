#!/usr/bin/env bash
# Box job for 80% Sure / 100-odds Sure: read team last-10 history from Sportradar and push it to Betspapa.
# Schedule at 07:30 and 20:30 GMT daily (see HANDOFF §5.6). Pass-through options: --dry-run --no-book --hours N.
set -euo pipefail
cd "$(dirname "$0")/.."
git pull -q --ff-only origin main 2>/dev/null || true
exec node scripts/sure-history-push.mjs "$@"
