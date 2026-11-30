import { eventBus } from '../../shared/event-bus';

export type PresenceStatus = 'online' | 'afk' | 'offline';

/** A page reload drops and re-opens the socket; this grace period avoids flashing "offline" to others. */
const OFFLINE_GRACE_MS = 1000;

/**
 * Aggregates per-tab (per-socket) activity into one status per user:
 * online if any tab is active, AFK if all tabs are idle, offline when no tabs remain.
 * Tabs report idle themselves after 60s without user interaction.
 */
class PresenceService {
  private readonly tabs = new Map<number, Map<string, boolean>>();
  private readonly published = new Map<number, PresenceStatus>();
  private readonly offlineTimers = new Map<number, NodeJS.Timeout>();

  connect(userId: number, socketId: string, active: boolean): void {
    let userTabs = this.tabs.get(userId);
    if (!userTabs) this.tabs.set(userId, (userTabs = new Map()));
    userTabs.set(socketId, active);
    this.recompute(userId);
  }

  setActive(userId: number, socketId: string, active: boolean): void {
    const userTabs = this.tabs.get(userId);
    if (!userTabs?.has(socketId) || userTabs.get(socketId) === active) return;
    userTabs.set(socketId, active);
    this.recompute(userId);
  }

  disconnect(userId: number, socketId: string): void {
    const userTabs = this.tabs.get(userId);
    if (!userTabs) return;
    userTabs.delete(socketId);
    if (userTabs.size === 0) this.tabs.delete(userId);
    this.recompute(userId);
  }

  status(userId: number): PresenceStatus {
    return this.published.get(userId) ?? 'offline';
  }

  statuses(userIds: number[]): Record<number, PresenceStatus> {
    return Object.fromEntries(userIds.map((id) => [id, this.status(id)]));
  }

  private compute(userId: number): PresenceStatus {
    const userTabs = this.tabs.get(userId);
    if (!userTabs || userTabs.size === 0) return 'offline';
    for (const active of userTabs.values()) if (active) return 'online';
    return 'afk';
  }

  private recompute(userId: number): void {
    const next = this.compute(userId);
    const pending = this.offlineTimers.get(userId);
    if (pending) {
      clearTimeout(pending);
      this.offlineTimers.delete(userId);
    }
    if (next === 'offline') {
      this.offlineTimers.set(
        userId,
        setTimeout(() => {
          this.offlineTimers.delete(userId);
          this.publish(userId, this.compute(userId));
        }, OFFLINE_GRACE_MS),
      );
      return;
    }
    this.publish(userId, next);
  }

  private publish(userId: number, status: PresenceStatus): void {
    if (this.status(userId) === status) return;
    if (status === 'offline') this.published.delete(userId);
    else this.published.set(userId, status);
    eventBus.publish('presence.changed', { userId, status });
  }
}

export const presence = new PresenceService();
