import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { reducedMotion } from './motion.ts';

const read = () =>
  location.hash
    .replace(/^#\/?/, '')
    .split('?')[0]!
    .split('/')
    .filter(Boolean);

/** Minimal hash router: "#/items/3" -> ['items', '3']. Switching sections cross-fades the page. */
export function useRoute(): string[] {
  const [parts, setParts] = useState(read);
  const current = useRef(parts);
  useEffect(() => {
    const on = () => {
      const next = read();
      const prev = current.current;
      current.current = next;
      const newSection = (next[0] ?? '') !== (prev[0] ?? '');
      // Opening or closing an offer's sheet keeps the list where it is.
      const keepScroll = !newSection && next[0] === 'offers';
      const apply = () => {
        setParts(next);
        if (!keepScroll) window.scrollTo({ top: 0 });
      };
      if (newSection && 'startViewTransition' in document && !reducedMotion()) {
        document.startViewTransition(() => flushSync(apply));
      } else {
        apply();
      }
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return parts;
}

export function go(path: string): void {
  location.hash = `#${path.startsWith('/') ? path : `/${path}`}`;
}
