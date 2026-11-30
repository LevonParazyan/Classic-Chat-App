import { parseCookie } from 'cookie';
import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { config } from '../config';
import { resolveSession, type AuthContext } from '../modules/auth/sessions.service';
import { AppError, unauthorized } from '../shared/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function readSessionToken(cookieHeader: string | undefined): string | undefined {
  if (!cookieHeader) return undefined;
  return parseCookie(cookieHeader)[config.session.cookieName];
}

export function setSessionCookie(res: Response, token: string, persistent: boolean) {
  res.cookie(config.session.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.appUrl.startsWith('https://'),
    path: '/',
    // Without maxAge the cookie lives until the browser is closed ("Keep me signed in" unchecked).
    ...(persistent ? { maxAge: config.session.persistentTtlMs } : {}),
  });
}

export async function loadAuth(req: Request, res: Response, next: NextFunction) {
  const token = readSessionToken(req.headers.cookie);
  req.auth = (await resolveSession(token)) ?? undefined;
  // The DB expiry slides forward with use; keep the browser cookie's lifetime in step with it.
  if (token && req.auth?.renewed && req.auth.persistent) setSessionCookie(res, token, true);
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) return next(unauthorized());
  next();
}

export function auth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

export function clientIp(req: Request): string {
  return (req.ip ?? '').replace(/^::ffff:/, '');
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large (max 20 MB)' : err.message;
    res.status(400).json({ error: { code: 'upload', message } });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'too_large', message: 'Request is too large' } });
    return;
  }
  console.error(err);
  res.status(500).json({ error: { code: 'internal', message: 'Internal server error' } });
};
