import { useEffect, useRef } from 'preact/hooks';

// Runs `fn` when `key` changes, never on the first render. A screen builds its own first value; this is for the
// changes after it, e.g. a title saved while the Post dialog is open rebuilds that dialog's post texts.
export function useOnChange(key: unknown, fn: () => void): void {
  const seen = useRef(key);
  useEffect(() => {
    if (Object.is(seen.current, key)) return;
    seen.current = key;
    fn();
  }, [key]);
}
