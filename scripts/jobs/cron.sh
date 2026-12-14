#!/usr/bin/env bash
# Crontab entry point for the Betspapa autonomous jobs:  bash /opt/betspapa/app/scripts/jobs/cron.sh <job>
# Runs from /opt/betspapa/app, one at a time per job (flock), logs to $ENGINE_DATA_DIR/jobs/logs/<job>.log.
# Disable one job: touch /opt/betspapa/data/jobs/disabled/<job>  (all jobs: .../disabled/all). See HANDOFF 5b.
set -u
JOB="${1:?job name}"
DATA="${ENGINE_DATA_DIR:-/opt/betspapa/data}"
mkdir -p "$DATA/jobs/logs"
LOG="$DATA/jobs/logs/$JOB.log"
if [ -f "$LOG" ] && [ "$(stat -c %s "$LOG")" -gt 2000000 ]; then tail -c 1000000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"; fi
cd /opt/betspapa/app || exit 1
exec 9>"$DATA/jobs/$JOB.flock"
if ! flock -n 9; then echo "=== $(date -u +%FT%TZ) $JOB busy, skipped" >> "$LOG"; exit 0; fi
{
  echo "=== $(date -u +%FT%TZ) $JOB start ($(cat DEPLOYED_COMMIT 2>/dev/null || echo '?'))"
  ENGINE_DATA_DIR="$DATA" PATH=/usr/local/bin:/usr/bin:/bin timeout 3600 /usr/bin/node scripts/jobs/run.mjs "$JOB"
  RC=$?
  echo "=== $(date -u +%FT%TZ) $JOB exit $RC"
} >> "$LOG" 2>&1
