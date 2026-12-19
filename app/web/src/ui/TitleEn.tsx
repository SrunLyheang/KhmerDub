import { useEffect, useState } from 'preact/hooks';
import { translateTitle } from '../api/client.js';

const seen = new Map<string, string>();
const pending = new Map<string, Promise<string>>();

function fetchEn(text: string): Promise<string> {
  let p = pending.get(text);
  if (!p) {
    p = translateTitle(text)
      .then((r) => { if (r.en) seen.set(text, r.en); return r.en; })
      .finally(() => pending.delete(text));
    pending.set(text, p);
  }
  return p;
}

// The English of a YouTube title (Google Translate), as a small line under it. Silent when Google fails or the title
// is already English. Latin letters, digits, punctuation, symbols (emoji) and spaces only: already English, so no
// Google call and no second line (Google's near-copy, "A Overpowered" -> "An Overpowered", read as the title shown
// twice).
const LATIN_ONLY = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\p{Z}\p{M}\uFE0F\u200D]*$/u;

export function TitleEn({ text }: { text: string }) {
  // Keep the text with its translation so a stale one never shows under a different title.
  const [got, setGot] = useState({ text, en: seen.get(text) ?? '' });
  useEffect(() => {
    const cached = seen.get(text);
    setGot({ text, en: cached ?? '' });
    if (!text.trim() || cached !== undefined || LATIN_ONLY.test(text)) return;
    let live = true;
    fetchEn(text).then((en) => { if (live) setGot({ text, en }); }, () => {});
    return () => { live = false; };
  }, [text]);
  const en = got.text === text ? got.en : (seen.get(text) ?? '');
  return en && en.toLowerCase() !== text.toLowerCase() ? <span class="title-en hint">{en}</span> : null;
}
