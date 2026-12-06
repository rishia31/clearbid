import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Platform } from '../../../server/domain/types.ts';
import { PLATFORM_LABEL, dollars, duration, parseDollars, toDollarInput } from '../lib/format.ts';

// Line icons drawn on a 24px grid in the spirit of SF Symbols.
const ICONS = {
  home: 'M3.5 10.5 12 4l8.5 6.5V19a1 1 0 0 1-1 1H15v-5.5H9V20H4.5a1 1 0 0 1-1-1z',
  tray: 'M3.5 13.5 6 5.5h12l2.5 8M3.5 13.5V18A1.5 1.5 0 0 0 5 19.5h14a1.5 1.5 0 0 0 1.5-1.5v-4.5m-17 0h5a3.5 3.5 0 0 0 7 0h5',
  timer: 'M12 8.5v4l2.75 1.75M9.75 2.75h4.5M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
  box: 'M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4zm0 0L12 11.5l8.5-4M12 11.5v9',
  list: 'M9 6.5h11.5M9 12h11.5M9 17.5h11.5M4.25 6.5h.01M4.25 12h.01M4.25 17.5h.01',
  flask: 'M9.5 3.5h5m-4 0V9L5.1 18.4A1.4 1.4 0 0 0 6.3 20.5h11.4a1.4 1.4 0 0 0 1.2-2.1L13.5 9V3.5M7.4 14.5h9.2',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4 0a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  bell: 'M6 9a6 6 0 1 1 12 0c0 6.5 2.5 8.5 2.5 8.5h-17S6 15.5 6 9m4.3 11.5a2 2 0 0 0 3.4 0',
  plus: 'M12 5v14M5 12h14',
  xmark: 'M6.5 6.5l11 11m0-11-11 11',
  chevron: 'M9.5 5.5 16 12l-6.5 6.5',
  search: 'M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14zm9.5 3-4.6-4.6',
  tag: 'M3.5 12.3V4.5a1 1 0 0 1 1-1h7.8l8.2 8.2a1 1 0 0 1 0 1.4l-7.4 7.4a1 1 0 0 1-1.4 0zM8 8h.01',
  arrowUp: 'M12 19V5m-6 6 6-6 6 6',
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 18, weight = 1.7 }: { name: IconName; size?: number; weight?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={weight} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICONS[name]} />
    </svg>
  );
}

export function PlatformTag({ p, small }: { p: Platform; small?: boolean }) {
  return (
    <span className={`platform ${small ? 'small' : ''}`}>
      <span className="pdot" style={{ background: `var(--p-${p})` }} />
      {PLATFORM_LABEL[p]}
    </span>
  );
}

export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'accent';

export function Badge({ tone, children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone ?? ''}`}>{children}</span>;
}

const TONES: Record<string, Tone | undefined> = {
  active: 'good',
  in_window: 'accent',
  pending_payment: 'warn',
  sold: 'info',
  pending: 'accent',
  accepted: 'good',
  declined: 'bad',
  countered: 'info',
  withdrawn: 'warn',
  open: 'accent',
  won_better_sale: 'good',
  accepted_other_offer: 'good',
  accepted_original: 'info',
  lost: 'bad',
  paused: 'warn',
  error: 'bad',
  completed: 'good',
  conflict: 'bad',
  ok: 'good',
  failed: 'bad',
  blocked: 'bad',
};

const LABELS: Record<string, string> = {
  in_window: 'In a window',
  pending_payment: 'Awaiting payment',
  won_better_sale: 'Better sale',
  accepted_other_offer: 'Better offer',
  accepted_original: 'Took original',
  superseded: 'Item sold',
  ok: 'Done',
};

export function statusLabel(status: string): string {
  const s = LABELS[status] ?? status.replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={TONES[status]}>{statusLabel(status)}</Badge>;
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

export function Metric({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'bad' }) {
  return (
    <div className="metric">
      <div className="label">{label}</div>
      <div className={`value ${tone ?? ''}`}>{value}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  );
}

export function Countdown({ to, now }: { to: number; now: number }) {
  const left = to - now;
  return <span className="num">{left > 0 ? duration(left) : 'Closing…'}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Field({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span>
        {label}
        {help && <span className="help">{help}</span>}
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

export function CloseButton({ onClick, label = 'Close' }: { onClick: () => void; label?: string }) {
  return (
    <button className="icon-btn tinted icon" onClick={onClick} aria-label={label} style={{ width: 30, height: 30, color: 'var(--text-2)' }}>
      <Icon name="xmark" size={14} weight={2.2} />
    </button>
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
          <CloseButton onClick={onClose} />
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
          <CloseButton onClick={onClose} />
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
    <div className="stack tight" style={{ gap: 10 }}>
      <div className="netbar" aria-hidden>
        <div className="net" style={{ width: w(net) }} />
        <div className="fee" style={{ width: w(fees) }} />
        {shipping > 0 && <div className="ship" style={{ width: w(shipping) }} />}
      </div>
      <div className="legend">
        <span>
          <span className="pdot" style={{ background: 'var(--accent)' }} /> You keep {dollars(net)}
        </span>
        <span>
          <span className="pdot fee-dot" /> Fees {dollars(fees)}
        </span>
        {shipping > 0 && (
          <span>
            <span className="pdot" style={{ background: 'var(--teal)' }} /> Shipping {dollars(shipping)}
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
  return (
    <div className="empty" aria-label="Loading">
      <span className="spinner" />
    </div>
  );
}
