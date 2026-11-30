// End-to-end checks against a running server: `docker compose up -d` then `npm run test:e2e`.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { io } from 'socket.io-client';

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const run = Date.now().toString(36);
const sockets = [];

class Client {
  constructor(name) {
    this.name = `${name}_${run}`;
    this.email = `${this.name}@test.local`;
    this.cookie = '';
    this.events = [];
  }

  async call(method, path, body) {
    const isForm = body instanceof FormData;
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { cookie: this.cookie, ...(body && !isForm ? { 'content-type': 'application/json' } : {}) },
      body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    return { status: res.status, data };
  }

  async ok(method, path, body) {
    const r = await this.call(method, path, body);
    assert.ok(r.status < 300, `${this.name} ${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
    return r.data;
  }

  async register() {
    const { user } = await this.ok('POST', '/auth/register', { email: this.email, username: this.name, password: 'password123' });
    this.id = user.id;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.socket = io(BASE, { extraHeaders: { cookie: this.cookie }, transports: ['websocket'], auth: { active: true } });
      sockets.push(this.socket);
      this.socket.onAny((event, payload) => this.events.push({ event, payload }));
      this.socket.on('connect', resolve);
      this.socket.on('connect_error', reject);
    });
  }

  async waitFor(event, predicate = () => true, timeoutMs = 3000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const hit = this.events.find((e) => e.event === event && predicate(e.payload));
      if (hit) return hit.payload;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`${this.name}: timed out waiting for ${event}`);
  }

  send(chatId, body, extra = {}) {
    return this.socket.timeout(5000).emitWithAck('message:send', { chatId, body, ...extra });
  }
}

const alice = new Client('alice');
const bob = new Client('bob');
const carol = new Client('carol');
let roomId;

before(async () => {
  for (const c of [alice, bob, carol]) await c.register();
  await Promise.all([alice.connect(), bob.connect(), carol.connect()]);
});

after(() => sockets.forEach((s) => s.disconnect()));

test('registration rejects duplicate email and username', async () => {
  const dupEmail = await new Client('x').call('POST', '/auth/register', { email: alice.email, username: `other_${run}`, password: 'password123' });
  assert.equal(dupEmail.status, 409);
  const dupName = await new Client('x').call('POST', '/auth/register', { email: `n_${run}@t.local`, username: alice.name, password: 'password123' });
  assert.equal(dupName.status, 409);
});

test('public room: create, join, realtime message delivery', async () => {
  ({ chatId: roomId } = await alice.ok('POST', '/rooms', { name: `general-${run}`, description: 'test room', visibility: 'public' }));
  const catalog = await bob.ok('GET', `/rooms/public?q=general-${run}`);
  assert.equal(catalog.rooms.length, 1);
  await bob.ok('POST', `/rooms/${roomId}/join`);
  await carol.ok('POST', `/rooms/${roomId}/join`);
  await bob.waitFor('chats:changed');

  const started = Date.now();
  const ack = await alice.send(roomId, 'Hello team 👋\nsecond line');
  assert.ok(ack.ok, ack.error);
  const received = await bob.waitFor('message:new', (m) => m.id === ack.message.id);
  assert.equal(received.body, 'Hello team 👋\nsecond line');
  assert.ok(Date.now() - started < 3000, 'delivered within 3 seconds');

  const { chats } = await bob.ok('GET', '/chats');
  assert.equal(chats.find((c) => c.id === roomId).unread, 1);
  await bob.ok('POST', `/chats/${roomId}/read`, { messageId: ack.message.id });
  const after = await bob.ok('GET', '/chats');
  assert.equal(after.chats.find((c) => c.id === roomId).unread, 0);
});

test('message size limit, reply, edit and delete', async () => {
  const tooLong = await alice.send(roomId, 'x'.repeat(3073));
  assert.equal(tooLong.ok, false);

  const original = (await alice.send(roomId, 'original')).message;
  const reply = (await bob.send(roomId, 'a reply', { replyToId: original.id })).message;
  assert.equal(reply.replyTo.id, original.id);

  const edited = await bob.ok('PATCH', `/messages/${reply.id}`, { body: 'edited reply' });
  assert.ok(edited.message.editedAt);
  const notMine = await carol.call('PATCH', `/messages/${reply.id}`, { body: 'hijack' });
  assert.equal(notMine.status, 403);

  const carolDelete = await carol.call('DELETE', `/messages/${original.id}`);
  assert.equal(carolDelete.status, 403, 'plain members cannot delete others’ messages');
  await alice.ok('DELETE', `/messages/${reply.id}`); // owner moderates
  await carol.waitFor('message:deleted', (e) => e.messageId === reply.id);
});

test('history pagination returns older pages in order', async () => {
  for (let i = 0; i < 60; i++) await alice.send(roomId, `bulk ${i}`);
  const first = await bob.ok('GET', `/chats/${roomId}/messages`);
  assert.equal(first.messages.length, 50);
  const older = await bob.ok('GET', `/chats/${roomId}/messages?before=${first.messages[0].id}`);
  assert.ok(older.messages.length > 0);
  assert.ok(older.messages.at(-1).id < first.messages[0].id);
});

test('room moderation: admin rules, ban = removal, file access revoked', async () => {
  // Bob uploads a file and sends it.
  const form = new FormData();
  form.append('comment', 'spec');
  form.append('file', new Blob(['hello file']), 'spec-v3 – ü.txt');
  const { attachment } = await bob.ok('POST', `/chats/${roomId}/attachments`, form);
  const sent = await bob.send(roomId, '', { attachmentIds: [attachment.id] });
  assert.ok(sent.ok, sent.error);
  assert.equal(sent.message.attachments[0].name, 'spec-v3 – ü.txt');

  await alice.ok('PUT', `/rooms/${roomId}/admins/${bob.id}`);
  const adminBansOwner = await bob.call('PUT', `/rooms/${roomId}/bans/${alice.id}`);
  assert.equal(adminBansOwner.status, 403);
  const adminDemotesOwner = await bob.call('DELETE', `/rooms/${roomId}/admins/${alice.id}`);
  assert.equal(adminDemotesOwner.status, 403);

  await alice.ok('DELETE', `/rooms/${roomId}/admins/${bob.id}`);
  await alice.ok('PUT', `/rooms/${roomId}/bans/${bob.id}`);
  await bob.waitFor('chat:removed', (e) => e.chatId === roomId && e.reason === 'banned');

  const download = await bob.call('GET', `/attachments/${attachment.id}`);
  assert.equal(download.status, 404, 'banned user loses file access');
  const carolDownload = await fetch(`${BASE}/api/attachments/${attachment.id}`, { headers: { cookie: carol.cookie } });
  assert.equal(carolDownload.status, 200, 'file remains for current members');
  assert.equal(await carolDownload.text(), 'hello file');

  const rejoin = await bob.call('POST', `/rooms/${roomId}/join`);
  assert.equal(rejoin.status, 403);
  const { bans } = await alice.ok('GET', `/rooms/${roomId}/bans`);
  assert.equal(bans[0].bannedBy.id, alice.id);
  await alice.ok('DELETE', `/rooms/${roomId}/bans/${bob.id}`);
  await bob.ok('POST', `/rooms/${roomId}/join`);

  const ownerLeave = await alice.call('POST', `/rooms/${roomId}/leave`);
  assert.equal(ownerLeave.status, 400);
});

test('private rooms are invitation-only and hidden from the catalog', async () => {
  const { chatId } = await alice.ok('POST', '/rooms', { name: `secret-${run}`, description: '', visibility: 'private' });
  const catalog = await bob.ok('GET', `/rooms/public?q=secret-${run}`);
  assert.equal(catalog.rooms.length, 0);
  assert.equal((await bob.call('POST', `/rooms/${chatId}/join`)).status, 404);
  await alice.ok('POST', `/rooms/${chatId}/invitations`, { username: bob.name });
  await bob.waitFor('invitations:changed');
  await bob.ok('POST', `/invitations/${chatId}/accept`);
  const { members } = await alice.ok('GET', `/chats/${chatId}/members`);
  assert.equal(members.length, 2);
});

test('friends, personal messages and user-to-user ban freezing history', async () => {
  const noFriend = await alice.call('POST', `/chats/direct/${carol.id}`);
  assert.equal(noFriend.status, 403);

  await alice.ok('POST', '/contacts/requests', { username: carol.name, message: 'hi!' });
  const { incoming } = await carol.ok('GET', '/contacts');
  assert.equal(incoming[0].message, 'hi!');
  await carol.ok('POST', `/contacts/requests/${incoming[0].id}/accept`);

  const { chatId } = await alice.ok('POST', `/chats/direct/${carol.id}`);
  await carol.waitFor('chats:changed');
  const dm = await alice.send(chatId, 'private hello');
  assert.ok(dm.ok, dm.error);
  await carol.waitFor('message:new', (m) => m.id === dm.message.id);

  await carol.ok('POST', `/contacts/bans/${alice.id}`);
  const blocked = await alice.send(chatId, 'are you there?');
  assert.equal(blocked.ok, false, 'banned pair cannot message');
  const history = await alice.ok('GET', `/chats/${chatId}/messages`);
  assert.equal(history.messages.length, 1, 'history stays readable');
  const { chats } = await alice.ok('GET', '/chats');
  assert.equal(chats.find((c) => c.id === chatId).canSend, false);
  const reRequest = await alice.call('POST', '/contacts/requests', { username: carol.name });
  assert.equal(reRequest.status, 403);

  // A user ban blocks every kind of contact, room invitations included (both directions).
  const { chatId: aliceRoom } = await alice.ok('POST', '/rooms', { name: `ban-invite-${run}`, description: '', visibility: 'private' });
  assert.equal((await alice.call('POST', `/rooms/${aliceRoom}/invitations`, { username: carol.name })).status, 403);
  const { chatId: carolRoom } = await carol.ok('POST', '/rooms', { name: `ban-invite2-${run}`, description: '', visibility: 'private' });
  assert.equal((await carol.call('POST', `/rooms/${carolRoom}/invitations`, { username: alice.name })).status, 403);
});

test('resending a message with the same clientId does not duplicate it', async () => {
  const { chatId } = await alice.ok('POST', '/rooms', { name: `dedupe-${run}`, description: '', visibility: 'public' });
  const clientId = crypto.randomUUID();
  const first = await alice.send(chatId, 'once', { clientId });
  const retry = await alice.send(chatId, 'once', { clientId });
  assert.ok(first.ok && retry.ok);
  assert.equal(retry.message.id, first.message.id);
  const { messages } = await alice.ok('GET', `/chats/${chatId}/messages`);
  assert.equal(messages.length, 1);
});

test('presence aggregates tabs: online, AFK only when all tabs idle, offline when closed', async () => {
  const isAlice = (e) => e.userId === alice.id;
  const secondTab = io(BASE, { extraHeaders: { cookie: alice.cookie }, transports: ['websocket'], auth: { active: true } });
  sockets.push(secondTab);
  await new Promise((r) => secondTab.on('connect', r));

  bob.events = [];
  alice.socket.emit('activity', false);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!bob.events.some((e) => e.event === 'presence' && isAlice(e.payload) && e.payload.status === 'afk'), 'one active tab keeps user online');

  secondTab.emit('activity', false);
  await bob.waitFor('presence', (p) => isAlice(p) && p.status === 'afk', 2000);

  secondTab.emit('activity', true);
  await bob.waitFor('presence', (p) => isAlice(p) && p.status === 'online', 2000);

  const started = Date.now();
  alice.socket.disconnect();
  secondTab.disconnect();
  await bob.waitFor('presence', (p) => isAlice(p) && p.status === 'offline', 2500);
  assert.ok(Date.now() - started < 2500);
  await alice.connect();
});

test('sessions: list and revoke another session only', async () => {
  const other = new Client('alice');
  other.email = alice.email;
  await other.ok('POST', '/auth/login', { email: alice.email, password: 'password123', remember: false });
  const { sessions } = await alice.ok('GET', '/sessions');
  assert.ok(sessions.length >= 2);
  const target = sessions.find((s) => !s.current);
  await alice.ok('DELETE', `/sessions/${target.id}`);
  assert.equal((await alice.call('GET', '/auth/me')).status, 200, 'current session unaffected');
});

test('account deletion removes owned rooms', async () => {
  const dave = new Client('dave');
  await dave.register();
  const { chatId } = await dave.ok('POST', '/rooms', { name: `daves-${run}`, description: '', visibility: 'public' });
  await bob.ok('POST', `/rooms/${chatId}/join`);
  await dave.ok('DELETE', '/auth/account', { password: 'password123' });
  await bob.waitFor('chat:removed', (e) => e.chatId === chatId && e.reason === 'deleted');
  assert.equal((await bob.call('GET', `/chats/${chatId}/messages`)).status, 404);
});
