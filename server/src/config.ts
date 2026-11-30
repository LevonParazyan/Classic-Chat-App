import path from 'node:path';

function env(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Error(`Missing required env variable ${name}`);
  return value;
}

export const config = {
  port: Number(env('PORT', '3000')),
  databaseUrl: env('DATABASE_URL', 'postgres://chat:chat@localhost:5432/chat'),
  appUrl: env('APP_URL', 'http://localhost:3000'),
  uploadDir: path.resolve(env('UPLOAD_DIR', './data/uploads')),
  staticDir: process.env.STATIC_DIR ? path.resolve(process.env.STATIC_DIR) : undefined,
  smtp: {
    host: process.env.SMTP_HOST,
    port: Number(env('SMTP_PORT', '1025')),
    from: env('SMTP_FROM', 'Classic Chat <no-reply@chat.local>'),
  },
  limits: {
    messageBytes: 3 * 1024,
    fileBytes: 20 * 1024 * 1024,
    imageBytes: 3 * 1024 * 1024,
    historyPageSize: 50,
  },
  session: {
    cookieName: 'sid',
    persistentTtlMs: 30 * 24 * 60 * 60 * 1000,
    browserSessionTtlMs: 24 * 60 * 60 * 1000,
  },
  passwordResetTtlMs: 60 * 60 * 1000,
};
