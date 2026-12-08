import { Cloud, CloudOff, RefreshCw, AlertTriangle, HardDrive } from 'lucide-react';
import { useStockFlowStore } from '@/store/useStockFlowStore';

export function CloudSyncPill() {
  const cloudSync = useStockFlowStore((s) => s.cloudSync);

  const meta = {
    synced: {
      icon: <Cloud size={14} />,
      label: 'Synced',
      dot: '#7bd8a4',
    },
    syncing: {
      icon: <RefreshCw size={14} className="animate-spin" />,
      label: 'Syncing…',
      dot: '#f4b181',
    },
    checking: {
      icon: <RefreshCw size={14} className="animate-spin" />,
      label: 'Checking…',
      dot: '#f4b181',
    },
    offline: {
      icon: <CloudOff size={14} />,
      label: 'Offline',
      dot: '#e3b978',
    },
    conflict: {
      icon: <AlertTriangle size={14} />,
      label: 'Conflict',
      dot: '#f29388',
    },
    'local-only': {
      icon: <HardDrive size={14} />,
      label: 'Local-first',
      dot: '#a8d5ba',
    },
  }[cloudSync.status];

  return (
    <div
      className="flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs"
      style={{
        background: 'rgba(255, 255, 255, 0.04)',
        borderColor: 'var(--sf-rail-border)',
        color: 'var(--sf-rail-ink)',
      }}
      title={cloudSync.message}
      data-testid="cloud-sync-pill"
    >
      <span className="flex items-center gap-2 font-medium">
        <span className="h-2 w-2 rounded-full" style={{ background: meta.dot }} />
        {meta.label}
      </span>
      <span style={{ color: 'var(--sf-rail-muted)' }}>{meta.icon}</span>
    </div>
  );
}
