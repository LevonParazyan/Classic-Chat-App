import { Router } from 'express';
import { z } from 'zod';
import { auth, requireAuth } from '../../http/middleware';
import { idParam, parse } from '../../shared/validation';
import * as chats from './chats.service';
import * as rooms from './rooms.service';

const roomInput = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[^\s#].*$/, 'must not start with "#" or whitespace'),
  description: z.string().max(500).default(''),
  visibility: z.enum(['public', 'private']),
});

export const chatsRouter = Router();
chatsRouter.use(requireAuth);

chatsRouter.get('/', async (req, res) => {
  res.json({ chats: await chats.listMyChats(auth(req).userId) });
});

chatsRouter.get('/:id/members', async (req, res) => {
  res.json({ members: await chats.listMembers(parse(idParam, req.params.id), auth(req).userId) });
});

chatsRouter.post('/:id/read', async (req, res) => {
  const { messageId } = parse(z.object({ messageId: idParam }), req.body);
  await chats.markRead(parse(idParam, req.params.id), auth(req).userId, messageId);
  res.status(204).end();
});

chatsRouter.post('/direct/:userId', async (req, res) => {
  res.json({ chatId: await chats.openDirectChat(auth(req).userId, parse(idParam, req.params.userId)) });
});

export const roomsRouter = Router();
roomsRouter.use(requireAuth);

roomsRouter.get('/public', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 100) : '';
  res.json({ rooms: await rooms.publicCatalog(auth(req).userId, q) });
});

roomsRouter.post('/', async (req, res) => {
  const chatId = await rooms.createRoom(auth(req).userId, parse(roomInput, req.body));
  res.status(201).json({ chatId });
});

roomsRouter.get('/:id', async (req, res) => {
  res.json({ room: await rooms.getRoomDetails(parse(idParam, req.params.id), auth(req).userId) });
});

roomsRouter.put('/:id', async (req, res) => {
  await rooms.updateRoom(parse(idParam, req.params.id), auth(req).userId, parse(roomInput, req.body));
  res.status(204).end();
});

roomsRouter.delete('/:id', async (req, res) => {
  await rooms.deleteRoom(parse(idParam, req.params.id), auth(req).userId);
  res.status(204).end();
});

roomsRouter.post('/:id/join', async (req, res) => {
  await rooms.joinRoom(parse(idParam, req.params.id), auth(req).userId);
  res.status(204).end();
});

roomsRouter.post('/:id/leave', async (req, res) => {
  await rooms.leaveRoom(parse(idParam, req.params.id), auth(req).userId);
  res.status(204).end();
});

roomsRouter.put('/:id/admins/:userId', async (req, res) => {
  await rooms.setAdmin(parse(idParam, req.params.id), auth(req).userId, parse(idParam, req.params.userId), true);
  res.status(204).end();
});

roomsRouter.delete('/:id/admins/:userId', async (req, res) => {
  await rooms.setAdmin(parse(idParam, req.params.id), auth(req).userId, parse(idParam, req.params.userId), false);
  res.status(204).end();
});

roomsRouter.get('/:id/bans', async (req, res) => {
  res.json({ bans: await rooms.listBans(parse(idParam, req.params.id), auth(req).userId) });
});

roomsRouter.put('/:id/bans/:userId', async (req, res) => {
  await rooms.banFromRoom(parse(idParam, req.params.id), auth(req).userId, parse(idParam, req.params.userId));
  res.status(204).end();
});

roomsRouter.delete('/:id/bans/:userId', async (req, res) => {
  await rooms.unbanFromRoom(parse(idParam, req.params.id), auth(req).userId, parse(idParam, req.params.userId));
  res.status(204).end();
});

roomsRouter.post('/:id/invitations', async (req, res) => {
  const { username } = parse(z.object({ username: z.string().trim().min(1) }), req.body);
  await rooms.inviteToRoom(parse(idParam, req.params.id), auth(req).userId, username);
  res.status(204).end();
});

export const invitationsRouter = Router();
invitationsRouter.use(requireAuth);

invitationsRouter.get('/', async (req, res) => {
  res.json({ invitations: await rooms.listMyInvitations(auth(req).userId) });
});

invitationsRouter.post('/:chatId/accept', async (req, res) => {
  await rooms.joinRoom(parse(idParam, req.params.chatId), auth(req).userId);
  res.status(204).end();
});

invitationsRouter.delete('/:chatId', async (req, res) => {
  await rooms.declineInvitation(parse(idParam, req.params.chatId), auth(req).userId);
  res.status(204).end();
});
