import http from 'node:http';
import { config } from './config';
import { migrate } from './db/migrate';
import { pool } from './db/pool';
import { createApp } from './http/app';
import { purgeAbandonedUploads } from './modules/attachments/attachments.service';
import { storage } from './modules/attachments/storage';
import { purgeExpiredSessions } from './modules/auth/sessions.service';
import { createRealtimeGateway } from './realtime/gateway';

const HOUSEKEEPING_INTERVAL_MS = 60 * 60 * 1000;

async function waitForDatabase(attempts = 30): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      console.log(`[db] waiting for database (${i}/${attempts})...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function main() {
  storage.init();
  await waitForDatabase();
  await migrate();

  const server = http.createServer(createApp());
  const io = createRealtimeGateway(server);

  const housekeeping = setInterval(() => {
    purgeExpiredSessions().catch((err) => console.error('[housekeeping]', err));
    purgeAbandonedUploads().catch((err) => console.error('[housekeeping]', err));
  }, HOUSEKEEPING_INTERVAL_MS);

  server.listen(config.port, () => console.log(`[server] listening on :${config.port}`));

  const shutdown = () => {
    clearInterval(housekeeping);
    io.close();
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
