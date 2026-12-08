import type { ReactNode } from 'react';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div
      className="flex flex-col items-center justify-center rounded-2xl border border-dashed px-6 py-10 text-center"
      style={{ borderColor: 'var(--sf-line-strong)', background: 'var(--sf-panel-dim)' }}
    >
      {icon && (
        <div
          className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border"
          style={{
            background: 'var(--sf-panel-elevated)',
            borderColor: 'var(--sf-line)',
            color: 'var(--sf-accent)',
          }}
        >
          {icon}
        </div>
      )}
      <h3 className="text-base font-bold">{title}</h3>
      <p className="mt-1 max-w-md text-sm" style={{ color: 'var(--sf-muted)' }}>
        {description}
      </p>
      {action && <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
