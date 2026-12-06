// Live updates from the server over a WebSocket, plus the server's (possibly sped-up) clock.

import { useEffect, useState } from 'react';
import type { AppNotification } from '../../../server/domain/types.ts';

type ServerEvent =
  | { type: 'change'; scope: string; itemId?: number | null }
  | { type: 'notification'; notification: AppNotification };

const changeListeners = new Set<() => void>();
const notificationListeners = new Set<(n: AppNotification) => void>();
const statusListeners = new Set<(s: boolean) => void>();
let connected = false;
let debounce: ReturnType<typeof setTimeout> | null = null;

function fireChange() {
  if (debounce) clearTimeout(debounce);
  debounce = setTimeout(() => {
    debounce = null;
    for (const fn of changeListeners) fn();
  }, 120);
}

function setConnected(v: boolean) {
  connected = v;
  for (const fn of statusListeners) fn(v);
}

export function connectLive(): void {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => {
    setConnected(true);
    fireChange();
  };
  ws.onmessage = (ev) => {
    let msg: ServerEvent;
    try {
      msg = JSON.parse(String(ev.data)) as ServerEvent;
    } catch {
      return;
    }
    if (msg.type === 'notification') {
      for (const fn of notificationListeners) fn(msg.notification);
      fireChange();
    } else {
      if (msg.scope === 'clock' || msg.scope === 'all') void syncClock();
      fireChange();
    }
  };
  ws.onclose = () => {
    setConnected(false);
    setTimeout(connectLive, 1500);
  };
}

export function onChange(fn: () => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

export function onNotification(fn: (n: AppNotification) => void): () => void {
  notificationListeners.add(fn);
  return () => notificationListeners.delete(fn);
}

export function useConnected(): boolean {
  const [v, setV] = useState(connected);
  useEffect(() => {
    statusListeners.add(setV);
    return () => {
      statusListeners.delete(setV);
    };
  }, []);
  return v;
}

// ----- server clock -----

let anchor = { server: Date.now(), local: Date.now(), speed: 1 };
const clockListeners = new Set<() => void>();

export async function syncClock(): Promise<void> {
  const res = await fetch('/api/clock');
  if (!res.ok) return;
  const { now, speed } = (await res.json()) as { now: number; speed: number };
  anchor = { server: now, local: Date.now(), speed };
  for (const fn of clockListeners) fn();
}

export function serverNow(): number {
  return anchor.server + (Date.now() - anchor.local) * anchor.speed;
}

export function clockSpeed(): number {
  return anchor.speed;
}

/** The server's clock, re-rendered on an interval suited to the simulation speed. */
export function useServerNow(): number {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const tick = () => setNow(serverNow());
    const ms = anchor.speed >= 30 ? 250 : 1000;
    const id = setInterval(tick, ms);
    clockListeners.add(tick);
    return () => {
      clearInterval(id);
      clockListeners.delete(tick);
    };
  }, []);
  return now;
}

setInterval(() => void syncClock(), 30_000);
