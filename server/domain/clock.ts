// All engine code reads time through a Clock, so the simulator can run faster than real
// time and tests can step time by hand.

export interface TimerHandle {
  cancel(): void;
}

export interface Clock {
  now(): number;
  /** Run fn once the clock reaches `at` (clock time, ms). */
  at(at: number, fn: () => void): TimerHandle;
}

/** Real time multiplied by a speed factor, anchored at construction. */
export class ScaledClock implements Clock {
  private realAnchor = Date.now();
  private clockAnchor = Date.now();
  private speedFactor: number;
  private timers = new Set<{ at: number; fn: () => void; handle: ReturnType<typeof setTimeout> | null }>();

  constructor(speed = 1) {
    this.speedFactor = speed;
  }

  get speed(): number {
    return this.speedFactor;
  }

  now(): number {
    return this.clockAnchor + (Date.now() - this.realAnchor) * this.speedFactor;
  }

  setSpeed(speed: number): void {
    if (!(speed > 0)) throw new Error('Speed must be positive');
    this.clockAnchor = this.now();
    this.realAnchor = Date.now();
    this.speedFactor = speed;
    for (const t of this.timers) this.arm(t);
  }

  at(at: number, fn: () => void): TimerHandle {
    const t = { at, fn, handle: null as ReturnType<typeof setTimeout> | null };
    this.timers.add(t);
    this.arm(t);
    return {
      cancel: () => {
        if (t.handle) clearTimeout(t.handle);
        this.timers.delete(t);
      },
    };
  }

  private arm(t: { at: number; fn: () => void; handle: ReturnType<typeof setTimeout> | null }): void {
    if (t.handle) clearTimeout(t.handle);
    const realDelay = Math.max(0, (t.at - this.now()) / this.speedFactor);
    // setTimeout caps at ~24.8 days; re-arm in steps for anything longer.
    const step = Math.min(realDelay, 2 ** 31 - 1);
    t.handle = setTimeout(() => {
      if (this.now() + 1 < t.at) return this.arm(t);
      this.timers.delete(t);
      t.fn();
    }, step);
  }
}

/** A clock that only moves when told to. Timers fire in order during advance(). */
export class ManualClock implements Clock {
  private current: number;
  private timers: Array<{ at: number; seq: number; fn: () => void; cancelled: boolean }> = [];
  private seq = 0;

  constructor(start = Date.UTC(2026, 11, 6, 12, 0, 0)) {
    this.current = start;
  }

  now(): number {
    return this.current;
  }

  at(at: number, fn: () => void): TimerHandle {
    const t = { at, seq: this.seq++, fn, cancelled: false };
    this.timers.push(t);
    return { cancel: () => (t.cancelled = true) };
  }

  /** Move time forward, firing due timers in order. Awaits between timers so async handlers settle. */
  async advance(ms: number): Promise<void> {
    const end = this.current + ms;
    for (;;) {
      const due = this.timers
        .filter((t) => !t.cancelled && t.at <= end)
        .sort((a, b) => a.at - b.at || a.seq - b.seq)[0];
      if (!due) break;
      due.cancelled = true;
      this.current = Math.max(this.current, due.at);
      due.fn();
      await settle();
    }
    this.current = end;
    await settle();
  }
}

/** Let pending promise callbacks run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
}

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
