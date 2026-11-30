import fs from 'node:fs';
import path from 'node:path';
import express, { Router } from 'express';
import { config } from '../config';
import { attachmentsRouter } from '../modules/attachments/attachments.routes';
import { authRouter, sessionsRouter } from '../modules/auth/auth.routes';
import { chatsRouter, invitationsRouter, roomsRouter } from '../modules/chats/chats.routes';
import { contactsRouter } from '../modules/contacts/contacts.routes';
import { messagesRouter } from '../modules/messages/messages.routes';
import { notFound } from '../shared/errors';
import { errorHandler, loadAuth } from './middleware';

export function createApp() {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  const api = Router();
  api.use(express.json({ limit: '64kb' }));
  api.use(loadAuth);
  api.get('/health', (_req, res) => {
    res.json({ ok: true });
  });
  api.use('/auth', authRouter);
  api.use('/sessions', sessionsRouter);
  api.use('/contacts', contactsRouter);
  api.use('/chats', chatsRouter);
  api.use('/rooms', roomsRouter);
  api.use('/invitations', invitationsRouter);
  api.use(messagesRouter);
  api.use(attachmentsRouter);
  api.use(() => {
    throw notFound('Unknown API endpoint');
  });
  app.use('/api', api);

  // In production the built SPA is served by the same process; every non-API route falls back to index.html.
  if (config.staticDir && fs.existsSync(config.staticDir)) {
    const indexHtml = path.join(config.staticDir, 'index.html');
    app.use(express.static(config.staticDir, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/(api|socket\.io)\/).*/, (_req, res) => res.sendFile(indexHtml));
  }

  app.use(errorHandler);
  return app;
}
