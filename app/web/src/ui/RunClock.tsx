import { useEffect, useState } from 'preact/hooks';
import { clock } from '../logic/format.js';

export function RunClock({ startedAt }: { startedAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return <span class="num">{clock(Math.max(0, (now - startedAt) / 1000))}</span>;
}
