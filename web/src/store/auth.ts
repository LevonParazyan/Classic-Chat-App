import { create } from 'zustand';
import { api } from '../api/client';
import type { User } from '../api/types';

interface AuthState {
  user: User | null;
  checked: boolean;
  check: () => Promise<void>;
  setUser: (user: User | null) => void;
  logout: () => Promise<void>;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  checked: false,
  check: async () => {
    try {
      const { user } = await api.auth.me();
      set({ user, checked: true });
    } catch {
      set({ user: null, checked: true });
    }
  },
  setUser: (user) => set({ user, checked: true }),
  logout: async () => {
    await api.auth.logout().catch(() => undefined);
    set({ user: null });
  },
}));
