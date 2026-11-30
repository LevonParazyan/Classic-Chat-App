import { EventEmitter } from 'node:events';
import type { MessageDto } from '../modules/messages/messages.types';
import type { PresenceStatus } from '../modules/presence/presence.service';

export interface DomainEvents {
  'message.created': { chatId: number; message: MessageDto };
  'message.updated': { chatId: number; message: MessageDto };
  'message.deleted': { chatId: number; messageId: number };
  'chat.read': { chatId: number; userId: number; messageId: number };
  'chat.updated': { chatId: number };
  'chat.deleted': { chatId: number; memberIds: number[] };
  'member.joined': { chatId: number; userId: number };
  'member.removed': { chatId: number; userId: number; reason: 'left' | 'banned' };
  'member.roleChanged': { chatId: number; userId: number };
  'room.bansChanged': { chatId: number };
  'invitation.created': { chatId: number; userId: number };
  'contacts.changed': { userIds: number[] };
  'presence.changed': { userId: number; status: PresenceStatus };
  'session.revoked': { sessionIds: string[] };
}

export type DomainEventName = keyof DomainEvents;

/**
 * In-process, ordered domain event queue. Services publish only after their DB transaction commits,
 * so subscribers (realtime gateway, future XMPP bridge, ...) always observe persisted state.
 * Swapping this for Redis/NATS pub-sub is the scaling path for running several app instances.
 */
class EventBus {
  private readonly emitter = new EventEmitter();
  private readonly queue: Array<() => void> = [];
  private draining = false;

  constructor() {
    this.emitter.setMaxListeners(50);
  }

  publish<K extends DomainEventName>(name: K, payload: DomainEvents[K]): void {
    this.queue.push(() => this.emitter.emit(name, payload));
    if (!this.draining) {
      this.draining = true;
      setImmediate(() => this.drain());
    }
  }

  subscribe<K extends DomainEventName>(name: K, handler: (payload: DomainEvents[K]) => void | Promise<void>): void {
    this.emitter.on(name, (payload: DomainEvents[K]) => {
      Promise.resolve()
        .then(() => handler(payload))
        .catch((err) => console.error(`[event-bus] handler for ${name} failed`, err));
    });
  }

  private drain(): void {
    while (this.queue.length) this.queue.shift()!();
    this.draining = false;
  }
}

export const eventBus = new EventBus();
