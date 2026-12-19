export interface Term {
  zh: string;
  km: string;
  line: string;
}

export function parseGlossary(text: string): Term[] {
  const out: Term[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const parts = line.split('=');
    if (!line || parts.length !== 2) continue;
    const [zh, km] = parts.map((s) => s.trim()) as [string, string];
    if (zh && km) out.push({ zh, km, line: `${zh}=${km}` });
  }
  return out;
}

export function removeTerm(text: string, zh: string): string {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => l.split('=')[0]!.trim() === zh);
  if (at < 0) return text;
  lines.splice(at, 1);
  const kept = lines.filter((l, i) => l.trim() !== '' || i < lines.length - 1);
  const joined = kept.join('\n');
  return joined === '' || joined.endsWith('\n') ? joined : `${joined}\n`;
}
