// The push-notification experience: incoming notifications pop up as cards with action
// buttons (Shop it / Accept now / Counter), and the bell keeps the history.

import { useCallback, useEffect, useState } from 'react';
import type { AppNotification } from '../../../server/domain/types.ts';
import { api, useApi } from '../lib/api.ts';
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

export function Toasts() {
  const [toasts, setToasts] = useState<AppNotification[]>([]);
  const { busy, result, act } = useNotificationAction();

  const dismiss = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);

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
        <div key={n.id} className={`toast ${TONE[n.kind] ?? ''}`} onClick={() => openTarget(n)} style={{ cursor: 'pointer' }}>
          <div className="row top between">
            <div className="t-title grow">{n.title}</div>
            <button
              className="ghost icon small"
              aria-label="Dismiss"
              onClick={(e) => {
                e.stopPropagation();
                dismiss(n.id);
              }}
            >
              ✕
            </button>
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
      ))}
      {result && !toasts.some((t) => t.id === result.id) && (
        <ResultToast key={`${result.id}-${result.text}`} text={result.text} ok={result.ok} />
      )}
    </div>
  );
}

function ResultToast({ text, ok }: { text: string; ok: boolean }) {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setShow(false), 4000);
    return () => clearTimeout(t);
  }, []);
  if (!show) return null;
  return (
    <div className={`toast ${ok ? 'good' : 'bad'}`}>
      <div className="t-title">{text}</div>
    </div>
  );
}

export function Bell() {
  const [open, setOpen] = useState(false);
  const { data } = useApi<AppNotification[]>('/notifications');
  const { busy, result, act } = useNotificationAction();
  const unread = (data ?? []).filter((n) => !n.readAt).length;
  const now = serverNow();

  const toggle = async () => {
    if (!open && 'Notification' in window && Notification.permission === 'default') {
      void Notification.requestPermission();
    }
    setOpen((o) => !o);
  };

  return (
    <>
      <button className="ghost icon bell" onClick={toggle} aria-label={`Notifications (${unread} unread)`}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && <span className="n">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 54 }} onClick={() => setOpen(false)} />
          <div className="panel">
            <div className="card-head">
              <h3>Notifications</h3>
              <button className="small ghost" onClick={() => api('/notifications/read-all', { body: {} })}>
                Mark all read
              </button>
            </div>
            {(data ?? []).length === 0 && <div className="empty">Nothing yet.</div>}
            {(data ?? []).map((n) => (
              <div
                key={n.id}
                className={`notif ${n.readAt ? '' : 'unread'} ${n.resolvedAt ? 'resolved' : ''}`}
                onClick={() => {
                  if (!n.readAt) void api(`/notifications/${n.id}/read`, { body: {} });
                  setOpen(false);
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
