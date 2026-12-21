import { create } from 'zustand';

interface ToastAction {
    label: string;
    run: () => void;
}

interface ToastState {
    toast: { id: number; message: string; action?: ToastAction } | null;
    showToast: (message: string, action?: ToastAction) => void;
    hideToast: () => void;
}

/** One short message at a time. A new one replaces the old one. */
export const useToastStore = create<ToastState>((set) => ({
    toast: null,
    showToast: (message, action) => set((state) => ({
        toast: { id: (state.toast?.id ?? 0) + 1, message, action },
    })),
    hideToast: () => set({ toast: null }),
}));

export const showToast = (message: string, action?: ToastAction) => useToastStore.getState().showToast(message, action);
