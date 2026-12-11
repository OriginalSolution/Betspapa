// Betspapa API under pm2. Secrets come from /opt/betspapa/env.json (chmod 600, not in git).
const env = require('/opt/betspapa/env.json');
module.exports = {
  apps: [{
    name: 'betspapa-api',
    cwd: '/opt/betspapa/app',
    script: '/usr/bin/node',
    args: 'server/index.mjs',
    interpreter: 'none', // index.mjs only listens when it is argv[1], so run node directly
    exec_mode: 'fork',
    instances: 1,
    autorestart: true,
    max_restarts: 50,
    restart_delay: 3000,
    max_memory_restart: '1500M',
    env: Object.assign({}, env, { PORT: '5700', ENGINE_DATA_DIR: '/opt/betspapa/data' }),
  }],
};
