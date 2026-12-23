import { create } from 'zustand';

interface PendingWaiter {
  resolve: (token: string) => void;
  reject: (err: Error) => void;
}

interface StepupState {
  token: string | null;
  expiresAt: number;
  open: boolean;
  waiters: PendingWaiter[];
  openPrompt: () => Promise<string>;
  completeStepup: (token: string, expiresInSecs: number) => void;
  cancelStepup: () => void;
  clearStepup: () => void;
}

export const useStepupStore = create<StepupState>((set, get) => ({
  token: null,
  expiresAt: 0,
  open: false,
  waiters: [],
  openPrompt: () => {
    const { token, expiresAt } = get();
    if (token && Date.now() < expiresAt) {
      return Promise.resolve(token);
    }
    return new Promise<string>((resolve, reject) => {
      set((state) => ({
        open: true,
        waiters: [...state.waiters, { resolve, reject }],
      }));
    });
  },
  completeStepup: (token, expiresInSecs) => {
    const waiters = get().waiters;
    set({
      token,
      expiresAt: Date.now() + Math.max(30, expiresInSecs - 10) * 1000,
      open: false,
      waiters: [],
    });
    for (const w of waiters) {
      w.resolve(token);
    }
  },
  cancelStepup: () => {
    const waiters = get().waiters;
    set({ open: false, waiters: [] });
    for (const w of waiters) {
      w.reject(new Error('已取消 OTP 安全验证'));
    }
  },
  clearStepup: () => {
    set({ token: null, expiresAt: 0 });
  },
}));

export function getValidStepupToken(): string | null {
  const { token, expiresAt } = useStepupStore.getState();
  if (token && Date.now() < expiresAt) {
    return token;
  }
  return null;
}

export function requestMfaStepup(): Promise<string> {
  return useStepupStore.getState().openPrompt();
}

