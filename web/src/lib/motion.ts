// Motion helpers: exit animations that finish before unmount, and reduced-motion awareness.

import { useCallback, useEffect, useRef, useState } from 'react';

export function reducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Plays an exit animation before a dismissal really happens. `closing` drives a CSS class;
 * `close()` flips it and calls `onClosed` after `ms` (immediately when motion is reduced).
 */
export function useExit(onClosed: () => void, ms: number) {
  const [closing, setClosing] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(onClosed);
  latest.current = onClosed;
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const close = useCallback(() => {
    if (timer.current) return;
    setClosing(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setClosing(false);
      latest.current();
    }, reducedMotion() ? 0 : ms);
  }, [ms]);
  return { closing, close };
}
