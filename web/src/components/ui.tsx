import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Platform } from '../../../server/domain/types.ts';
import { PLATFORM_LABEL, dollars, duration, parseDollars, toDollarInput } from '../lib/format.ts';

export function PlatformTag({ p, small }: { p: Platform; small?: boolean }) {
  return (
    <span className={`platform ${small ? 'small' : ''}`}>
      <span className="pdot" style={{ background: `var(--p-${p})` }} />
      {PLATFORM_LABEL[p]}
    </span>
  );
}

export function Badge({ tone, children }: { tone?: 'good' | 'warn' | 'bad' | 'info' | 'accent'; children: ReactNode }) {
  return <span className={`badge ${tone ?? ''}`}>{children}</span>;
}

const ITEM_TONE: Record<string, 'good' | 'warn' | 'bad' | 'info' | 'accent' | undefined> = {
  active: 'good',
  in_window: 'accent',
  pending_payment: 'warn',
  sold: 'info',
  draft: undefined,
  archived: undefined,
};

export function StatusBadge({ status }: { status: string }) {
  const tone =
    ITEM_TONE[status] ??
    ({
      pending: 'accent',
      accepted: 'good',
      declined: 'bad',
      countered: 'info',
      expired: undefined,
      withdrawn: 'warn',
      superseded: undefined,
      open: 'accent',
      won_better_sale: 'good',
      accepted_other_offer: 'good',
      accepted_original: 'info',
      cancelled: undefined,
      lost: 'bad',
      paused: 'warn',
      delisted: undefined,
      error: 'bad',
      completed: 'good',
      conflict: 'bad',
      ok: 'good',
      failed: 'bad',
      blocked: 'bad',
    } as Record<string, 'good' | 'warn' | 'bad' | 'info' | 'accent' | undefined>)[status];
  const label: Record<string, string> = {
    in_window: 'in window',
    pending_payment: 'awaiting payment',
    won_better_sale: 'beat it',
    accepted_other_offer: 'better offer',
    accepted_original: 'took original',
  };
  return <Badge tone={tone}>{label[status] ?? status.replace(/_/g, ' ')}</Badge>;
}

export function Stat({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className={`value ${tone ?? ''}`}>{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function Countdown({ to, now }: { to: number; now: number }) {
  const left = to - now;
  return <span className="num">{left > 0 ? duration(left) : 'closing…'}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Field({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>
        {label} {help && <span className="help">{help}</span>}
      </span>
      {children}
    </label>
  );
}

/** A dollar input that reports cents (or null when blank). */
export function MoneyInput({
  cents,
  onChange,
  placeholder,
  autoFocus,
}: {
  cents: number | null;
  onChange: (cents: number | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState(toDollarInput(cents));
  useEffect(() => {
    if (parseDollars(text) !== cents) setText(toDollarInput(cents));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cents]);
  return (
    <div className="money-input">
      <input
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseDollars(e.target.value));
        }}
        onBlur={() => cents !== null && setText(toDollarInput(cents))}
      />
    </div>
  );
}

export function Drawer({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true">
        <div className="drawer-head">
          <div className="grow">{title}</div>
          <button className="ghost icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>
  );
}

export function Modal({ title, onClose, children }: { title: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-wrap" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true">
        <div className="card-head">
          <h2>{title}</h2>
          <button className="ghost icon" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="card-body">{children}</div>
      </div>
    </div>
  );
}

/** Stacked bar: what the buyer pays, split into your net, fees and shipping. */
export function NetBar({ gross, fees, shipping }: { gross: number; fees: number; shipping: number }) {
  if (gross <= 0) return null;
  const net = Math.max(0, gross - fees - shipping);
  const w = (x: number) => `${(x / gross) * 100}%`;
  return (
    <div className="stack tight">
      <div className="netbar" aria-hidden>
        <div className="net" style={{ width: w(net) }} />
        <div className="fee" style={{ width: w(fees) }} />
        {shipping > 0 && <div className="ship" style={{ width: w(shipping) }} />}
      </div>
      <div className="row tiny muted" style={{ gap: 14 }}>
        <span>
          <span className="pdot" style={{ background: 'var(--accent)' }} /> You net {dollars(net)}
        </span>
        <span>
          <span className="pdot" style={{ background: 'var(--warn)' }} /> Fees {dollars(fees)}
        </span>
        {shipping > 0 && (
          <span>
            <span className="pdot" style={{ background: 'var(--info)' }} /> Shipping {dollars(shipping)}
          </span>
        )}
      </div>
    </div>
  );
}

export function ErrorLine({ error }: { error: string | null | undefined }) {
  return error ? <div className="error">{error}</div> : null;
}

export function Loading() {
  return <div className="empty faint">Loading…</div>;
}
