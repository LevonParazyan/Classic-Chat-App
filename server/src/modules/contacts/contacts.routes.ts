import { Router } from 'express';
import { z } from 'zod';
import { auth, requireAuth } from '../../http/middleware';
import { idParam, parse } from '../../shared/validation';
import * as contacts from './contacts.service';

export const contactsRouter = Router();
contactsRouter.use(requireAuth);

contactsRouter.get('/', async (req, res) => {
  res.json(await contacts.listContacts(auth(req).userId));
});

contactsRouter.post('/requests', async (req, res) => {
  const body = parse(
    z
      .object({ username: z.string().trim().min(1).optional(), userId: idParam.optional(), message: z.string().max(500).default('') })
      .refine((b) => b.username || b.userId, 'username or userId is required'),
    req.body,
  );
  await contacts.sendFriendRequest(auth(req).userId, body, body.message);
  res.status(204).end();
});

contactsRouter.post('/requests/:id/accept', async (req, res) => {
  await contacts.acceptFriendRequest(auth(req).userId, parse(idParam, req.params.id));
  res.status(204).end();
});

contactsRouter.delete('/requests/:id', async (req, res) => {
  await contacts.deleteFriendRequest(auth(req).userId, parse(idParam, req.params.id));
  res.status(204).end();
});

contactsRouter.delete('/friends/:userId', async (req, res) => {
  await contacts.removeFriend(auth(req).userId, parse(idParam, req.params.userId));
  res.status(204).end();
});

contactsRouter.post('/bans/:userId', async (req, res) => {
  await contacts.banUser(auth(req).userId, parse(idParam, req.params.userId));
  res.status(204).end();
});

contactsRouter.delete('/bans/:userId', async (req, res) => {
  await contacts.unbanUser(auth(req).userId, parse(idParam, req.params.userId));
  res.status(204).end();
});
