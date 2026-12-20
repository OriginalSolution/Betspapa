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
    // Keep argv[1] as server/index.mjs (interpreter none). NODE_OPTIONS caps the V8 heap
    // so GC runs before RSS drifts toward the 1500 MB pm2 cap on the shared 16 GB VPS.
    env: Object.assign({}, env, {
      PORT: '5700',
      ENGINE_DATA_DIR: '/opt/betspapa/data',
      NODE_OPTIONS: [env.NODE_OPTIONS, '--max-old-space-size=900'].filter(Boolean).join(' '),
    }),
  }],
};
