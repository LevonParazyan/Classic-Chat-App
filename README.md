# ClassicChat

A classic web chat: registration/sessions, public & private rooms, personal messages, contacts, presence (online / AFK / offline), attachments, moderation, unread indicators and infinite history.

## Run

```bash
docker compose up
```

- App: http://localhost:3000
- Mail catcher (password-reset emails): http://localhost:8025

## Architecture

```
browser (React SPA) ──REST /api──►  Express routes ─► services (domain rules) ─► PostgreSQL
        ▲                                                    │
        └──── Socket.IO /socket.io ◄── realtime gateway ◄── event bus (domain events)
                                                             local FS (uploads)
```

One Node.js process serves the API, the WebSocket gateway and the built SPA; PostgreSQL stores everything except file blobs (local volume).

| Layer | Location | Responsibility |
|---|---|---|
| Transport | `server/src/modules/*/*.routes.ts`, `server/src/realtime/gateway.ts` | Validation (zod), auth, mapping to services |
| Domain services | `server/src/modules/*/*.service.ts` | All business rules, transactions; publish domain events after commit |
| Policy | `server/src/modules/chats/permissions.ts` | Pure owner/admin/member rules |
| Event bus | `server/src/shared/event-bus.ts` | Ordered in-process queue decoupling services from delivery |
| Presence | `server/src/modules/presence/presence.service.ts` | Aggregates per-tab activity into one status per user |
| Storage | `server/src/modules/attachments/storage.ts` | Opaque keys on local filesystem |

Key design points:

- **Unified chat model**: a personal dialog is a `chats` row of kind `direct` with exactly two members, so messages, attachments, unread counters and history work the same for rooms and dialogs.
- **Access checks at every read**: messages and files are served only after `requireMembership`, so losing membership (ban/leave) immediately revokes access to history and files, while files stay stored.
- **Messages are persisted before being fanned out**; offline users see them on next load (unread = messages after `last_read_message_id`).
- **Presence**: each tab reports `active/idle` (idle after 60 s without interaction). The server marks a user online if any tab is active, AFK if all are idle, offline when no sockets remain (1 s grace for reloads).
- **Sessions** are DB rows referenced by an httpOnly cookie, enabling the "active sessions" screen and per-browser logout; revoking a session also disconnects its sockets.
- **Scaling path**: swap the in-process event bus and Socket.IO adapter for Redis to run several app instances.

## Development

```bash
docker compose up -d db mail
cd server && npm i && DATABASE_URL=postgres://chat:chat@localhost:5432/chat npm run dev   # expose db port 5432 first
cd web && npm i && npm run dev                                                             # http://localhost:5173
```

End-to-end tests (against a running stack):

```bash
cd server && npm run test:e2e
```

## Decisions on ambiguous requirements

- "Remove member" is implemented as a ban, as section 2.4.8 specifies; the user can rejoin only after being unbanned.
- Admins can ban/remove plain members only. The owner can ban anyone except themselves. The owner can never lose admin status.
- Only the owner edits room settings or deletes the room. Any member can invite users.
- Personal dialogs become read-only when the friendship ends or either side bans the other. History stays visible.
- On account deletion, the user's own rooms and personal dialogs are deleted with their files. Messages in other rooms remain, shown as "deleted user".
- Layout follows the wireframe: rooms and contacts on the left, chat in the center, and room info and members on the right.
