import type { AppNotification } from '../domain/types.ts';

export type BusEvent =
  | { type: 'change'; scope: string; itemId?: number | null }
  | { type: 'notification'; notification: AppNotification };

/** Tiny pub/sub between the engine and the HTTP/WebSocket layer. */
export class Bus {
  private listeners = new Set<(e: BusEvent) => void>();
  on(fn: (e: BusEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(e: BusEvent): void {
    for (const fn of this.listeners) {
      try {
        fn(e);
      } catch (err) {
        console.error('[bus] listener failed', err);
      }
    }
  }
}

/**
 * Serializes async work per key (here: per item), so two flows on the same item never
 * interleave. This is the in-process equivalent of the spec's per-SKU distributed lock;
 * the database constraints are the backstop if it were ever bypassed.
 */
export class KeyedMutex {
  private tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return next;
  }
}

/** An error whose message is safe and useful to show the seller. */
export class UserError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'UserError';
    this.status = status;
  }
}
