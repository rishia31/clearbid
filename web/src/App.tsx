import type { ReactNode } from 'react';
import { Bell, Toasts } from './components/Notifications.tsx';
import { Icon, NumericText } from './components/ui.tsx';
import type { IconName } from './components/ui.tsx';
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

interface NavItem {
  path: string;
  label: string;
  icon: IconName;
  mobile?: boolean;
}

const NAV_MAIN: NavItem[] = [
  { path: '', label: 'Summary', icon: 'home', mobile: true },
  { path: 'offers', label: 'Offers', icon: 'tray', mobile: true },
  { path: 'windows', label: 'Windows', icon: 'timer', mobile: true },
  { path: 'inventory', label: 'Inventory', icon: 'box', mobile: true },
];
const NAV_MORE: NavItem[] = [
  { path: 'activity', label: 'Activity', icon: 'list' },
  { path: 'simulator', label: 'Simulator', icon: 'flask', mobile: true },
  { path: 'settings', label: 'Settings', icon: 'gear', mobile: true },
];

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
  else page = <div className="empty">This page doesn't exist.</div>;

  const activeKey = section === 'items' ? 'inventory' : section;
  const link = (n: NavItem) => (
    <a key={n.path} href={`#/${n.path}`} className={`nav-link ${activeKey === n.path ? 'active' : ''}`} aria-current={activeKey === n.path ? 'page' : undefined}>
      <Icon name={n.icon} />
      {n.label}
      {!!badge(n.path) && (
        <span className="count">
          <NumericText value={String(badge(n.path))} />
        </span>
      )}
    </a>
  );

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <div className="brand">
          <img src="/icon.svg" alt="" />
          ClearBid
        </div>
        {NAV_MAIN.map(link)}
        <div className="nav-group">Tools</div>
        {NAV_MORE.map(link)}
        <div className="sidebar-foot">
          <div className="clock-pill" title={connected ? 'Connected' : 'Reconnecting to the server'}>
            <span className={`live-dot ${connected ? '' : 'off'}`} />
            <strong>{new Date(now).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</strong>
            {clockSpeed() > 1 && <span className="faint">· {clockSpeed()}× time</span>}
          </div>
        </div>
      </nav>
      <div className="main">
        <header className="topbar">
          <div className="mobile-brand">
            <img src="/icon.svg" alt="" />
            ClearBid
          </div>
          <div className="row" style={{ gap: 4 }}>
            <a className="btn icon" href="#/inventory/new" aria-label="New item" title="New item">
              <Icon name="plus" size={20} />
            </a>
            <Bell />
          </div>
        </header>
        <main className="page">{page}</main>
      </div>
      <nav className="tabbar" aria-label="Main">
        {[...NAV_MAIN, ...NAV_MORE]
          .filter((n) => n.mobile)
          .map((n) => (
            <a key={n.path} href={`#/${n.path}`} className={activeKey === n.path ? 'active' : ''}>
              <Icon name={n.icon} size={23} weight={1.6} />
              {n.label}
              {!!badge(n.path) && <span className="dot" />}
            </a>
          ))}
      </nav>
      <Toasts />
    </div>
  );
}
