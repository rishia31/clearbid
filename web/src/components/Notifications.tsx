// The push-notification experience: incoming notifications pop up as cards with action
// buttons (Shop it / Accept now / Counter), and the bell keeps the history.

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AppNotification } from '../../../server/domain/types.ts';
import { api, useApi } from '../lib/api.ts';
import { CloseButton, Icon, NumericText } from './ui.tsx';
import { reducedMotion, useExit } from '../lib/motion.ts';
import { ago } from '../lib/format.ts';
import { onNotification, serverNow } from '../lib/live.ts';
import { go } from '../lib/router.ts';

const TONE: Record<string, string> = {
  double_sell: 'bad',
  delist_failed: 'bad',
  pause_failed: 'bad',
  window_lost: 'warn',
  window_original_gone: 'warn',
  payment_timeout: 'warn',
  offer_below_floor: 'warn',
  sold: 'good',
  offer_beats_reserve: 'good',
};

function useNotificationAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: number; text: string; ok: boolean } | null>(null);
  const act = useCallback(async (n: AppNotification, actionId: string) => {
    setBusy(`${n.id}:${actionId}`);
    try {
      const r = await api<{ message: string }>(`/notifications/${n.id}/action`, { body: { action: actionId } });
      setResult({ id: n.id, text: r.message, ok: true });
      return true;
    } catch (e) {
      setResult({ id: n.id, text: e instanceof Error ? e.message : String(e), ok: false });
      return false;
    } finally {
      setBusy(null);
    }
  }, []);
  return { busy, result, act };
}

function NotificationActions({
  n,
  busy,
  onAct,
}: {
  n: AppNotification;
  busy: string | null;
  onAct: (n: AppNotification, id: string) => void;
}) {
  if (!n.actions.length || n.resolvedAt) return null;
  return (
    <div className="t-actions">
      {n.actions.map((a) => (
        <button
          key={a.id}
          className={`small ${a.primary ? 'primary' : ''}`}
          disabled={busy !== null}
          onClick={(e) => {
            e.stopPropagation();
            onAct(n, a.id);
          }}
        >
          {busy === `${n.id}:${a.id}` ? '…' : a.label}
        </button>
      ))}
    </div>
  );
}

function openTarget(n: AppNotification) {
  if (typeof n.data.offerId === 'number' && ['offer_shop', 'offer', 'offer_below_floor', 'offer_beats_reserve', 'offer_during_window'].includes(n.kind)) {
    go(`/offers/${n.data.offerId}`);
  } else if (typeof n.data.itemId === 'number') {
    go(`/items/${n.data.itemId}`);
  }
}

const LEAVE_MS = 520;

/** Reserves a banner's height so neighbours glide when it arrives or leaves. */
function BannerSlot({ leaving, children }: { leaving?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const banner = el?.firstElementChild as HTMLElement | null;
    if (el && banner) el.style.setProperty('--h', `${banner.offsetHeight}px`);
  });
  return (
    <div ref={ref} className={`toast-slot ${leaving ? 'leaving' : ''}`}>
      {children}
    </div>
  );
}

export function Toasts() {
  const [toasts, setToasts] = useState<Array<AppNotification & { leaving?: boolean }>>([]);
  const { busy, result, act } = useNotificationAction();

  const dismiss = useCallback((id: number) => {
    setToasts((ts) => ts.map((t) => (t.id === id ? { ...t, leaving: true } : t)));
    setTimeout(() => setToasts((ts) => ts.filter((t) => t.id !== id)), reducedMotion() ? 0 : LEAVE_MS);
  }, []);

  useEffect(
    () =>
      onNotification((n) => {
        setToasts((ts) => [n, ...ts].slice(0, 4));
        const ttl = n.actions.length ? 45_000 : 9_000;
        setTimeout(() => dismiss(n.id), ttl);
        if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
          const sys = new Notification(n.title, { body: n.body, tag: `clearbid-${n.id}` });
          sys.onclick = () => {
            window.focus();
            openTarget(n);
          };
        }
      }),
    [dismiss],
  );

  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((n) => (
        <BannerSlot key={n.id} leaving={n.leaving}>
        <div className={`toast ${TONE[n.kind] ?? ''}`} onClick={() => openTarget(n)} style={{ cursor: 'pointer' }}>
          <img className="app-icon" src="/icon.svg" alt="" />
          <div style={{ minWidth: 0 }}>
          <div className="row top between">
            <div className="t-title grow">{n.title}</div>
            <span className="t-close" onClick={(e) => e.stopPropagation()}>
              <CloseButton label="Dismiss" onClick={() => dismiss(n.id)} />
            </span>
          </div>
          {n.body && <div className="t-body">{n.body}</div>}
          <NotificationActions
            n={n}
            busy={busy}
            onAct={async (nn, id) => {
              if (await act(nn, id)) dismiss(nn.id);
            }}
          />
          {result?.id === n.id && <div className={`tiny ${result.ok ? 'good' : 'bad'}`} style={{ marginTop: 6 }}>{result.text}</div>}
          </div>
        </div>
        </BannerSlot>
      ))}
      {result && !toasts.some((t) => t.id === result.id) && (
        <ResultToast key={`${result.id}-${result.text}`} text={result.text} ok={result.ok} />
      )}
    </div>
  );
}

function ResultToast({ text, ok }: { text: string; ok: boolean }) {
  const [phase, setPhase] = useState<'shown' | 'leaving' | 'gone'>('shown');
  useEffect(() => {
    const a = setTimeout(() => setPhase('leaving'), 4000);
    const b = setTimeout(() => setPhase('gone'), 4000 + (reducedMotion() ? 0 : LEAVE_MS));
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, []);
  if (phase === 'gone') return null;
  return (
    <BannerSlot leaving={phase === 'leaving'}>
      <div className={`toast ${ok ? 'good' : 'bad'}`}>
        <img className="app-icon" src="/icon.svg" alt="" />
        <div className={`t-title ${ok ? '' : 'bad'}`} style={{ alignSelf: 'center' }}>{text}</div>
      </div>
    </BannerSlot>
  );
}

export function Bell() {
  const [open, setOpen] = useState(false);
  const exit = useExit(() => setOpen(false), 180);
  const { data } = useApi<AppNotification[]>('/notifications');
  const { busy, result, act } = useNotificationAction();
  const unread = (data ?? []).filter((n) => !n.readAt).length;
  const now = serverNow();

  // Ring the bell when something new arrives (not on first load).
  const seen = useRef<number | null>(null);
  const [ring, setRing] = useState(0);
  useEffect(() => {
    if (!data) return;
    if (seen.current !== null && unread > seen.current) setRing((r) => r + 1);
    seen.current = unread;
  }, [data, unread]);

  const toggle = async () => {
    if (!open && 'Notification' in window && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
    if (open) exit.close();
    else setOpen(true);
  };

  return (
    <>
      <button className="ghost icon bell" onClick={toggle} aria-label={`Notifications (${unread} unread)`}>
        <span key={ring} className={ring ? 'ring' : undefined} style={{ display: 'grid' }}>
          <Icon name="bell" size={20} />
        </span>
        {unread > 0 && (
          <span className="n">
            <NumericText value={unread > 99 ? '99+' : String(unread)} />
          </span>
        )}
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 54 }} onClick={exit.close} />
          <div className={`panel ${exit.closing ? 'closing' : ''}`}>
            <div className="card-head">
              <h2>Notifications</h2>
              <button className="small ghost" disabled={unread === 0} onClick={() => api('/notifications/read-all', { body: {} })}>
                Mark all as read
              </button>
            </div>
            {(data ?? []).length === 0 && <div className="empty">Nothing yet.</div>}
            {(data ?? []).map((n) => (
              <div
                key={n.id}
                className={`notif ${n.readAt ? '' : 'unread'} ${n.resolvedAt ? 'resolved' : ''}`}
                onClick={() => {
                  if (!n.readAt) void api(`/notifications/${n.id}/read`, { body: {} });
                  exit.close();
                  openTarget(n);
                }}
                style={{ cursor: 'pointer' }}
              >
                <div className="row between top">
                  <div className="n-title strong grow">{n.title}</div>
                  <span className="tiny faint nowrap">{ago(n.createdAt, now)}</span>
                </div>
                {n.body && <div className="small muted" style={{ marginTop: 2 }}>{n.body}</div>}
                <NotificationActions n={n} busy={busy} onAct={(nn, id) => void act(nn, id)} />
                {result?.id === n.id && <div className={`tiny ${result.ok ? 'good' : 'bad'}`} style={{ marginTop: 6 }}>{result.text}</div>}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}
