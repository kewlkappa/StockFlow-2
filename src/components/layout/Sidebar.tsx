import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Package,
  TrendingUp,
  Sparkles,
  Receipt,
  Settings,
  Moon,
  Sun,
  X,
  Lock,
} from 'lucide-react';
import { useStockFlowStore } from '@/store/useStockFlowStore';
import { CloudSyncPill } from '@/components/layout/CloudSyncPill';

export const PRIMARY_NAV_ITEMS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/inventory', label: 'Inventory', icon: Package, end: false },
  { to: '/sales', label: 'Sales', icon: TrendingUp, end: false },
  { to: '/listings', label: 'Listing Studio', icon: Sparkles, end: false },
  { to: '/expenses', label: 'Expenses & Tax', icon: Receipt, end: false },
] as const;

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({ mobileOpen, onCloseMobile }: SidebarProps) {
  const theme = useStockFlowStore((s) => s.theme);
  const toggleTheme = useStockFlowStore((s) => s.toggleTheme);
  const businessName = useStockFlowStore((s) => s.db.settings.businessName);
  const pushToast = useStockFlowStore((s) => s.pushToast);

  const navContent = (
    <div
      className="flex h-full flex-col justify-between px-3.5 py-5"
      style={{
        background: 'linear-gradient(160deg, var(--sf-rail-bg-start), var(--sf-rail-bg-end) 82%)',
        color: 'var(--sf-rail-ink)',
      }}
    >
      <div>
        <div className="mb-6 flex items-center justify-between gap-2 px-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-extrabold tracking-tight"
              style={{
                background: 'linear-gradient(135deg, #f6b285, #c94e08)',
                color: '#1f130b',
                boxShadow: '0 4px 14px rgba(201, 78, 8, 0.35)',
              }}
            >
              SF
            </span>
            <div className="min-w-0">
              <div className="truncate text-[16px] font-extrabold tracking-tight text-[#fff7ec]">
                Stock<span style={{ color: '#f4b181' }}>Flow</span>{' '}
                <span className="text-[11px] font-semibold opacity-70">2</span>
              </div>
              <div
                className="truncate text-[11px]"
                style={{ color: 'var(--sf-rail-muted)' }}
                title={businessName}
              >
                {businessName}
              </div>
            </div>
          </div>

          {mobileOpen && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border md:hidden"
              style={{
                borderColor: 'var(--sf-rail-border)',
                background: 'rgba(255,255,255,0.06)',
                color: '#fff7ec',
              }}
            >
              <X size={18} />
            </button>
          )}
        </div>

        <div
          className="mb-2 px-2 text-[10px] font-bold uppercase tracking-[0.1em]"
          style={{ color: 'var(--sf-rail-muted)' }}
        >
          Workspace
        </div>

        <nav aria-label="Main navigation" className="flex flex-col gap-1">
          {PRIMARY_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={onCloseMobile}
              className="group flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-[13.5px] font-semibold transition"
              style={({ isActive }) => ({
                background: isActive ? 'var(--sf-rail-active-bg)' : 'transparent',
                borderColor: isActive ? 'var(--sf-rail-active-border)' : 'transparent',
                color: isActive ? 'var(--sf-rail-active-ink)' : 'var(--sf-rail-ink)',
              })}
            >
              <Icon size={17} className="shrink-0 opacity-90" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>

        <div
          className="mt-6 mb-2 px-2 text-[10px] font-bold uppercase tracking-[0.1em]"
          style={{ color: 'var(--sf-rail-muted)' }}
        >
          Preferences
        </div>

        <nav aria-label="Preferences navigation" className="flex flex-col gap-1">
          <NavLink
            to="/settings"
            onClick={onCloseMobile}
            className="flex min-h-[44px] items-center gap-2.5 rounded-xl border px-3 py-2 text-[13.5px] font-semibold transition"
            style={({ isActive }) => ({
              background: isActive ? 'var(--sf-rail-active-bg)' : 'transparent',
              borderColor: isActive ? 'var(--sf-rail-active-border)' : 'transparent',
              color: isActive ? 'var(--sf-rail-active-ink)' : 'var(--sf-rail-ink)',
            })}
          >
            <Settings size={17} className="shrink-0 opacity-90" />
            <span>Settings &amp; Data</span>
          </NavLink>
        </nav>
      </div>

      {/* Sidebar Footer: Live Cloud Sync, Theme Toggle (moved out of topbar), Lock */}
      <div className="mt-6 flex flex-col gap-2 border-t pt-4" style={{ borderColor: 'var(--sf-rail-border)' }}>
        <CloudSyncPill />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={toggleTheme}
            aria-pressed={theme === 'dark'}
            aria-label={theme === 'dark' ? 'Switch to Paper Light mode' : 'Switch to Espresso Dark mode'}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition"
            style={{
              background: 'rgba(255,255,255,0.05)',
              borderColor: 'var(--sf-rail-border)',
              color: 'var(--sf-rail-ink)',
            }}
          >
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            <span>{theme === 'dark' ? 'Paper' : 'Dark'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              pushToast({
                type: 'info',
                message: 'Passcode lock activates when deployed with Netlify Edge Auth.',
              })
            }
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition"
            style={{
              background: 'rgba(255,255,255,0.05)',
              borderColor: 'var(--sf-rail-border)',
              color: 'var(--sf-rail-muted)',
            }}
          >
            <Lock size={13} />
            <span>Lock</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop & iPad persistent rail (>=721px / md) */}
      <aside
        className="hidden h-dvh w-[212px] shrink-0 border-r md:sticky md:top-0 md:block"
        style={{ borderColor: 'var(--sf-rail-border)' }}
      >
        {navContent}
      </aside>

      {/* Mobile slide-over drawer + backdrop scrim */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 flex md:hidden"
          style={{ background: 'var(--sf-scrim)', backdropFilter: 'blur(2px)' }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onCloseMobile();
          }}
          data-testid="mobile-drawer-scrim"
        >
          <aside
            aria-label="Mobile navigation drawer"
            className="h-full w-[272px] max-w-[82vw] shadow-2xl"
          >
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
