import { create } from 'zustand';

import { AUTH_TOKEN_STORAGE_KEY } from '@/api/client';
import { authApi, type UserProfile } from '@/features/auth/auth.api';
import { useStepupStore } from '@/shared/stores/stepup.store';

interface AuthState {
  user: UserProfile | null;
  initialized: boolean;
  setUser: (user: UserProfile | null) => void;
  bootstrap: () => Promise<void>;
  logout: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  initialized: false,
  setUser: (user) => set({ user, initialized: true }),
  bootstrap: async () => {
    const token = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (!token) {
      set({ user: null, initialized: true });
      return;
    }
    try {
      const user = await authApi.me();
      set({ user, initialized: true });
    } catch {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      set({ user: null, initialized: true });
    }
  },
  logout: async () => {
    try {
      await authApi.logout();
    } finally {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      useStepupStore.getState().clearStepup();
      set({ user: null });
    }
  },
}));

