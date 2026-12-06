import type { Platform } from '../../../server/domain/types.ts';

export const PLATFORMS: Platform[] = ['ebay', 'poshmark', 'mercari', 'depop', 'grailed'];

export const PLATFORM_LABEL: Record<Platform, string> = {
  ebay: 'eBay',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  depop: 'Depop',
  grailed: 'Grailed',
};

export function dollars(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '—';
  const sign = cents < 0 ? '-' : '';
  return `${sign}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function signedDollars(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  return `${cents >= 0 ? '+' : ''}${dollars(cents)}`;
}

/** "45", "$45", "45.5" -> cents. Returns null for blanks or junk. */
export function parseDollars(s: string): number | null {
  const t = s.replace(/[$,\s]/g, '');
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export function toDollarInput(cents: number | null | undefined): string {
  return cents === null || cents === undefined ? '' : (cents / 100).toFixed(2);
}

export function pct(x: number | null | undefined, digits = 0): string {
  if (x === null || x === undefined || !Number.isFinite(x)) return '—';
  return `${(x * 100).toFixed(digits)}%`;
}

export function bpsPct(bps: number): string {
  return `${(bps / 100).toFixed(bps % 100 ? 1 : 0)}%`;
}

export function duration(ms: number): string {
  if (ms <= 0) return '0m';
  const totalMin = Math.floor(ms / 60_000);
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m.toString().padStart(2, '0')}m`;
  const s = Math.floor((ms % 60_000) / 1000);
  return m ? `${m}m ${s.toString().padStart(2, '0')}s` : `${s}s`;
}

export function minutesLabel(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function dateTime(ts: number): string {
  return new Date(ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function ago(ts: number, now: number): string {
  const ms = now - ts;
  if (ms < 60_000) return 'just now';
  return `${duration(ms).split(' ')[0]} ago`;
}

export function humanize(s: string): string {
  return s.replace(/_/g, ' ');
}
