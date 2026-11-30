import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { auth, requireAuth } from '../../http/middleware';
import { idParam, parse } from '../../shared/validation';
import * as messages from './messages.service';

export const sendMessageSchema = z.object({
  body: z.string().max(config.limits.messageBytes * 4).default(''),
  replyToId: idParam.nullish(),
  attachmentIds: z.array(z.uuid()).max(10).default([]),
  /** Client-generated id; resending with the same id returns the already stored message instead of a duplicate. */
  clientId: z.uuid().optional(),
});

export const messagesRouter = Router();
messagesRouter.use(requireAuth);

messagesRouter.get('/chats/:id/messages', async (req, res) => {
  const { before, limit } = parse(
    z.object({
      before: idParam.optional(),
      limit: z.coerce.number().int().min(1).max(100).default(config.limits.historyPageSize),
    }),
    req.query,
  );
  res.json({ messages: await messages.history(parse(idParam, req.params.id), auth(req).userId, before, limit) });
});

messagesRouter.post('/chats/:id/messages', async (req, res) => {
  const body = parse(sendMessageSchema, req.body);
  res.status(201).json({ message: await messages.sendMessage(parse(idParam, req.params.id), auth(req).userId, body) });
});

messagesRouter.patch('/messages/:id', async (req, res) => {
  const { body } = parse(z.object({ body: z.string() }), req.body);
  res.json({ message: await messages.editMessage(parse(idParam, req.params.id), auth(req).userId, body) });
});

messagesRouter.delete('/messages/:id', async (req, res) => {
  await messages.deleteMessage(parse(idParam, req.params.id), auth(req).userId);
  res.status(204).end();
});
