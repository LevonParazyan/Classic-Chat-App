import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { auth, clientIp, requireAuth, setSessionCookie } from '../../http/middleware';
import { parse } from '../../shared/validation';
import * as authService from './auth.service';
import * as sessions from './sessions.service';

const password = z.string().min(8, 'must be at least 8 characters').max(200);
const username = z
  .string()
  .trim()
  .min(3)
  .max(32)
  .regex(/^[A-Za-z0-9_.-]+$/, 'may contain only letters, digits, "_", "." and "-"');

const registerSchema = z.object({ email: z.email().max(254), username, password });
const loginSchema = z.object({ email: z.string().min(1), password: z.string().min(1), remember: z.boolean().default(true) });

export const authRouter = Router();

authRouter.post('/register', async (req, res) => {
  const body = parse(registerSchema, req.body);
  const user = await authService.register(body.email, body.username, body.password);
  const { token } = await sessions.createSession(user.id, true, req.get('user-agent') ?? '', clientIp(req));
  setSessionCookie(res, token, true);
  res.status(201).json({ user });
});

authRouter.post('/login', async (req, res) => {
  const body = parse(loginSchema, req.body);
  const user = await authService.authenticate(body.email, body.password);
  const { token } = await sessions.createSession(user.id, body.remember, req.get('user-agent') ?? '', clientIp(req));
  setSessionCookie(res, token, body.remember);
  res.json({ user });
});

authRouter.post('/logout', async (req, res) => {
  if (req.auth) await sessions.revokeSession(req.auth.userId, req.auth.sessionId);
  res.clearCookie(config.session.cookieName, { path: '/' });
  res.status(204).end();
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json({ user: await authService.getUser(auth(req).userId) });
});

authRouter.post('/forgot-password', async (req, res) => {
  const { email } = parse(z.object({ email: z.string().min(1) }), req.body);
  await authService.requestPasswordReset(email);
  res.status(204).end();
});

authRouter.post('/reset-password', async (req, res) => {
  const body = parse(z.object({ token: z.string().min(1), password }), req.body);
  await authService.resetPassword(body.token, body.password);
  res.status(204).end();
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  const body = parse(z.object({ currentPassword: z.string().min(1), newPassword: password }), req.body);
  await authService.changePassword(auth(req).userId, body.currentPassword, body.newPassword);
  res.status(204).end();
});

authRouter.delete('/account', requireAuth, async (req, res) => {
  const body = parse(z.object({ password: z.string().min(1) }), req.body);
  await authService.deleteAccount(auth(req).userId, body.password);
  res.clearCookie(config.session.cookieName, { path: '/' });
  res.status(204).end();
});

export const sessionsRouter = Router();
sessionsRouter.use(requireAuth);

sessionsRouter.get('/', async (req, res) => {
  const { userId, sessionId } = auth(req);
  res.json({ sessions: await sessions.listSessions(userId, sessionId) });
});

sessionsRouter.delete('/:id', async (req, res) => {
  const { id } = parse(z.object({ id: z.uuid() }), req.params);
  await sessions.revokeSession(auth(req).userId, id);
  if (id === auth(req).sessionId) res.clearCookie(config.session.cookieName, { path: '/' });
  res.status(204).end();
});
