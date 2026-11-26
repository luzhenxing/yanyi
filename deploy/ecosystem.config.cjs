/*
 * PM2 進程配置（正式部署二選一：PM2 或 systemd）。
 *
 *   pnpm build                       # 先產出 apps/web/dist
 *   pm2 start deploy/ecosystem.config.cjs
 *   pm2 save && pm2 startup          # 開機自啟
 *
 * 服務同時提供 API 與前端靜態檔（apps/web/dist 存在時），
 * 所以不需要另外掛 nginx 也能跑；要掛反向代理請把 / 轉到 127.0.0.1:8787。
 */
module.exports = {
  apps: [
    {
      name: 'yanyi',
      cwd: __dirname + '/..',
      script: 'packages/server/src/index.ts',
      interpreter: 'node',
      interpreter_args: '--env-file-if-exists=.env',
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: '8787',
      },
      // 資料庫是單檔 SQLite，只允許一個實例（cluster 模式會互搶寫鎖）。
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      out_file: 'logs/pm2-out.log',
      error_file: 'logs/pm2-error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
