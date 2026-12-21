import React, { useEffect } from 'react';
import { useToastStore } from '../toastStore';

const VISIBLE_MS = 4000;

export const Toast: React.FC = () => {
    const toast = useToastStore((state) => state.toast);
    const hideToast = useToastStore((state) => state.hideToast);

    useEffect(() => {
        if (!toast) return;
        const timer = window.setTimeout(hideToast, VISIBLE_MS);
        return () => window.clearTimeout(timer);
    }, [toast, hideToast]);

    if (!toast) return null;

    return (
        <div key={toast.id} className="m-toast" role="status" data-testid="mobile-toast">
            <span>{toast.message}</span>
            {toast.action && (
                <button
                    type="button"
                    onClick={() => {
                        toast.action?.run();
                        hideToast();
                    }}
                    data-testid="mobile-toast-action"
                >
                    {toast.action.label}
                </button>
            )}
        </div>
    );
};
