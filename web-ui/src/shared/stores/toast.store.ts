import { create } from 'zustand';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
}

const TOAST_SUCCESS_DISMISS_MS = 3_500;
const TOAST_ERROR_DISMISS_MS = 4_800;

interface ToastState {
  items: ToastItem[];
  push: (tone: ToastTone, message: string) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (tone, message) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((state) => ({ items: [...state.items.slice(-4), { id, tone, message }] }));
    window.setTimeout(
      () => {
        set((state) => ({ items: state.items.filter((t) => t.id !== id) }));
      },
      tone === 'error' ? TOAST_ERROR_DISMISS_MS : TOAST_SUCCESS_DISMISS_MS,
    );
  },
  dismiss: (id) => set((state) => ({ items: state.items.filter((t) => t.id !== id) })),
}));

export const toast = {
  success: (message: string) => useToastStore.getState().push('success', message),
  error: (message: string) => useToastStore.getState().push('error', message),
  info: (message: string) => useToastStore.getState().push('info', message),
};

