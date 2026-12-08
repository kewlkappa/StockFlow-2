import { NavLink } from 'react-router-dom';
import { LayoutDashboard, Package, TrendingUp, Sparkles, Menu } from 'lucide-react';

interface MobileBottomNavProps {
  onOpenMore: () => void;
}

const MOBILE_TABS = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/inventory', label: 'Inventory', icon: Package, end: false },
  { to: '/sales', label: 'Sales', icon: TrendingUp, end: false },
  { to: '/listings', label: 'Studio', icon: Sparkles, end: false },
] as const;

export function MobileBottomNav({ onOpenMore }: MobileBottomNavProps) {
  return (
    <nav
      aria-label="Mobile bottom navigation"
      className="sf-bottom-safe fixed right-0 bottom-0 left-0 z-40 grid grid-cols-5 border-t px-1 pt-1 md:hidden"
      style={{
        background: 'var(--sf-panel-float)',
        borderColor: 'var(--sf-line)',
        backdropFilter: 'blur(12px)',
      }}
    >
      {MOBILE_TABS.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition"
          style={({ isActive }) => ({
            color: isActive ? 'var(--sf-accent)' : 'var(--sf-muted)',
          })}
        >
          <Icon size={19} />
          <span>{label}</span>
        </NavLink>
      ))}
      <button
        type="button"
        onClick={onOpenMore}
        aria-label="More navigation options"
        className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold"
        style={{ color: 'var(--sf-muted)' }}
      >
        <Menu size={19} />
        <span>More</span>
      </button>
    </nav>
  );
}
