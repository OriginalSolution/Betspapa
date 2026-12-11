// Betspapa live relay under pm2 (separate from ecosystem.config.cjs so betspapa-api deploys never touch it).
// SportyBet reads leave through the WARP SOCKS5 proxy owned by pm2 app warp-proxy (read only use).
const env = require("/opt/betspapa/env.json");
module.exports = { apps: [{
  name: "betspapa-live-relay",
  cwd: "/opt/betspapa/app",
  script: "/usr/bin/node",
  args: "relay/server.mjs",
  interpreter: "none",
  exec_mode: "fork",
  instances: 1,
  autorestart: true,
  max_restarts: 50,
  restart_delay: 3000,
  max_memory_restart: "300M",
  env: { PORT: "5710", HOST: "127.0.0.1", UPSTREAM_SOCKS: "127.0.0.1:41080", RELAY_KEY: env.LIVE_RELAY_KEY },
}] };
