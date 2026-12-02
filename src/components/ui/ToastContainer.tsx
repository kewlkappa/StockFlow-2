import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useStockFlowStore } from '@/store/useStockFlowStore';

export function ToastContainer() {
  const toasts = useStockFlowStore((s) => s.toasts);
  const dismissToast = useStockFlowStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed right-4 bottom-20 left-4 z-[60] flex flex-col items-end gap-2 sm:left-auto md:bottom-5"
    >
      {toasts.map((toast) => {
        const icon =
          toast.type === 'success' ? (
            <CheckCircle2 size={17} style={{ color: 'var(--sf-success)' }} />
          ) : toast.type === 'error' ? (
            <XCircle size={17} style={{ color: 'var(--sf-danger)' }} />
          ) : toast.type === 'warning' ? (
            <AlertTriangle size={17} style={{ color: 'var(--sf-warning)' }} />
          ) : (
            <Info size={17} style={{ color: 'var(--sf-accent)' }} />
          );

        return (
          <div
            key={toast.id}
            role="status"
            className="sf-animate-in pointer-events-auto flex w-full max-w-sm items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm shadow-lg"
            style={{
              background: 'var(--sf-panel-elevated)',
              borderColor: 'var(--sf-line-strong)',
              boxShadow: 'var(--sf-shadow-md)',
            }}
          >
            <span className="shrink-0">{icon}</span>
            <span className="min-w-0 flex-1 font-medium" style={{ color: 'var(--sf-ink)' }}>
              {toast.message}
            </span>
            {toast.actionLabel && toast.onAction && (
              <button
                type="button"
                className="sf-btn sf-btn-ghost !min-h-[36px] !px-2.5 text-xs font-bold"
                style={{ color: 'var(--sf-accent)' }}
                onClick={() => {
                  toast.onAction?.();
                  dismissToast(toast.id);
                }}
              >
                {toast.actionLabel}
              </button>
            )}
            <button
              type="button"
              aria-label="Dismiss notification"
              className="sf-btn sf-btn-ghost !min-h-[36px] !min-w-[36px] !px-0"
              onClick={() => dismissToast(toast.id)}
            >
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
