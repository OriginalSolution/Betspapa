#!/usr/bin/env bash
# Deploy a commit of OriginalSolution/Betspapa to the Sheba VPS (api.betspapa.com).
# Run from a clone on the build box:  scripts/vps-deploy.sh [git-ref]   (default origin/main)
# Needs the VPS root key at /home/box/secrets/sheba-vps/id_ed25519 (or VPS_KEY=...).
# Touches only /opt/betspapa and the pm2 app betspapa-api. Never restarts Sheba's pm2 apps or nginx.
set -euo pipefail
REF="${1:-origin/main}"
HOST="${VPS_HOST:-root@46.202.189.18}"
KEY="${VPS_KEY:-/home/box/secrets/sheba-vps/id_ed25519}"
SSH=(ssh -i "$KEY" -o BatchMode=yes "$HOST")
git fetch -q origin
SHA="$(git rev-parse --short "$REF")"
STAMP="$(date +%Y%m%d-%H%M%S)"
echo "Deploying $REF ($SHA) to $HOST:/opt/betspapa/app"
"${SSH[@]}" "set -e; cd /opt/betspapa; rm -rf app.new; mkdir app.new"
git archive "$REF" | "${SSH[@]}" "tar -x -C /opt/betspapa/app.new"
"${SSH[@]}" "set -e; cd /opt/betspapa/app.new; echo $SHA > DEPLOYED_COMMIT; npm ci --omit=dev --no-audit --no-fund >/dev/null; node --check server/index.mjs; cd /opt/betspapa; mkdir -p releases; mv app releases/app-$STAMP; mv app.new app; ls -1dt releases/app-* | tail -n +4 | xargs -r rm -rf; pm2 reload /opt/betspapa/ecosystem.config.cjs --update-env >/dev/null; pm2 save >/dev/null; echo reloaded"
sleep 20
"${SSH[@]}" "curl -s -m 20 -o /dev/null -w 'health %{http_code}\n' http://127.0.0.1:5700/api/health; pm2 describe betspapa-api | grep -E ' status | restarts '"
echo "Rollback: ssh in, then  cd /opt/betspapa && mv app app.bad && mv releases/app-$STAMP app && pm2 reload betspapa-api"
