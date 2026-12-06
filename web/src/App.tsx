import type { ReactNode } from 'react';
import { Bell, Toasts } from './components/Notifications.tsx';
import { useApi } from './lib/api.ts';
import { clockSpeed, useConnected, useServerNow } from './lib/live.ts';
import { useRoute } from './lib/router.ts';
import { Dashboard } from './pages/Dashboard.tsx';
import { Offers } from './pages/Offers.tsx';
import { Windows } from './pages/Windows.tsx';
import { Inventory } from './pages/Inventory.tsx';
import { ItemDetail } from './pages/ItemDetail.tsx';
import { NewItem } from './pages/NewItem.tsx';
import { Simulator } from './pages/Simulator.tsx';
import { Settings } from './pages/Settings.tsx';
import { Activity } from './pages/Activity.tsx';

const NAV: Array<{ path: string; label: string; icon: ReactNode; mobile?: boolean }> = [
  { path: '', label: 'Home', icon: <Icon d="M3 10.5 12 3l9 7.5V21H3z" />, mobile: true },
  { path: 'offers', label: 'Offers', icon: <Icon d="M4 6h16M4 12h10M4 18h7" />, mobile: true },
  { path: 'windows', label: 'Windows', icon: <Icon d="M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" />, mobile: true },
  { path: 'inventory', label: 'Inventory', icon: <Icon d="M3 7l9-4 9 4-9 4-9-4zm0 5l9 4 9-4M3 17l9 4 9-4" />, mobile: true },
  { path: 'activity', label: 'Activity', icon: <Icon d="M3 12h4l3-8 4 16 3-8h4" /> },
  { path: 'simulator', label: 'Simulator', icon: <Icon d="M9 3h6M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4A1.5 1.5 0 0 0 20 19l-6-10V3" />, mobile: true },
  { path: 'settings', label: 'Settings', icon: <Icon d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1A1.7 1.7 0 0 0 19.4 9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />, mobile: true },
];

function Icon({ d }: { d: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

export function App() {
  const route = useRoute();
  const section = route[0] ?? '';
  const connected = useConnected();
  const now = useServerNow();
  const { data: counts } = useApi<{ pendingOffers: number; openWindows: unknown[] }>('/dashboard');
  const badge = (path: string) => (path === 'offers' ? counts?.pendingOffers : path === 'windows' ? counts?.openWindows.length : 0);

  let page: ReactNode;
  if (section === '') page = <Dashboard />;
  else if (section === 'offers') page = <Offers selectedId={route[1] ? Number(route[1]) : null} />;
  else if (section === 'windows') page = <Windows />;
  else if (section === 'inventory' && route[1] === 'new') page = <NewItem />;
  else if (section === 'inventory') page = <Inventory />;
  else if (section === 'items' && route[1]) page = <ItemDetail id={Number(route[1])} />;
  else if (section === 'simulator') page = <Simulator />;
  else if (section === 'settings') page = <Settings />;
  else if (section === 'activity') page = <Activity />;
  else page = <div className="empty">Page not found.</div>;

  const activeKey = section === 'items' ? 'inventory' : section;

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <div className="brand">
          <img src="/icon.svg" alt="" />
          <div>
            ClearBid
            <small>Every offer is a floor</small>
          </div>
        </div>
        {NAV.map((n) => (
          <a key={n.path} href={`#/${n.path}`} className={`nav-link ${activeKey === n.path ? 'active' : ''}`}>
            {n.icon}
            {n.label}
            {!!badge(n.path) && <span className="count">{badge(n.path)}</span>}
          </a>
        ))}
        <div className="sidebar-foot">
          <div className="row">
            <span className={`live-dot ${connected ? '' : 'off'}`} /> {connected ? 'Live' : 'Reconnecting…'}
          </div>
        </div>
      </nav>
      <div className="main">
        <header className="topbar">
          <div className="row grow small muted">
            <span className="hide-sm">Marketplace time</span>
            <span className="strong num" style={{ color: 'var(--text)' }}>
              {new Date(now).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
            </span>
            {clockSpeed() > 1 && <span className="badge accent">{clockSpeed()}× speed</span>}
          </div>
          <a className="btn" href="#/inventory/new" style={{ textDecoration: 'none' }}>
            + New item
          </a>
          <Bell />
        </header>
        <main className="page">{page}</main>
      </div>
      <nav className="tabbar" aria-label="Main">
        {NAV.filter((n) => n.mobile).map((n) => (
          <a key={n.path} href={`#/${n.path}`} className={activeKey === n.path ? 'active' : ''}>
            <div>{n.icon}</div>
            {n.label}
            {!!badge(n.path) && <span className="dot" />}
          </a>
        ))}
      </nav>
      <Toasts />
    </div>
  );
}
