#!/usr/bin/env bash
# Install (or refresh) the Betspapa jobs block in root's crontab. Idempotent: the block between the
# BEGIN/END markers is replaced; every other line (Sheba's jobs) is kept exactly. --remove deletes the block only.
# Run on the VPS:  bash /opt/betspapa/app/scripts/jobs/install-cron.sh [--remove]      (server clock is UTC = GMT)
set -euo pipefail
MODE="install"
if [ $# -gt 0 ] && [ "$1" = "--remove" ]; then MODE="remove"; fi
R='bash /opt/betspapa/app/scripts/jobs/cron.sh'
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
crontab -l 2>/dev/null | awk '/^# BEGIN betspapa-jobs/{skip=1;next} /^# END betspapa-jobs/{skip=0;next} !skip' > "$TMP" || true
if [ "$MODE" = "install" ]; then
  cat >> "$TMP" <<EOF
# BEGIN betspapa-jobs (managed by /opt/betspapa/app/scripts/jobs/install-cron.sh, see HANDOFF 5.13; times GMT)
0 3 * * * $R settle
0,30 5 * * * $R qc
30 6 * * * $R refresh-index
30 7,20 * * * $R sure-history
45 8 * * 1 $R weekly
40 9,10 * * * $R ultimate
0,30 11-23 * * * $R watchdog
# END betspapa-jobs
EOF
fi
crontab "$TMP"
if [ "$MODE" = "remove" ]; then echo "betspapa-jobs block removed"; else crontab -l | sed -n '/^# BEGIN betspapa-jobs/,/^# END betspapa-jobs/p'; fi
