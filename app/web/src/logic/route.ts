export type SettingsSection = 'keys' | 'captions' | 'network' | 'notifications' | 'presets' | 'glossary' | 'logo' | 'disk';
export type NewStep = 'source' | 'look' | 'start';
export type Route =
  | { name: 'home' }
  | { name: 'new'; step: NewStep }
  | { name: 'library' }
  | { name: 'schedule'; videoId?: string }
  | { name: 'analytics' }
  | { name: 'bestTimes' }
  | { name: 'movie'; id: string }
  | { name: 'movieSettings'; id: string }
  | { name: 'lines'; id: string; ep: string }
  | { name: 'check'; id: string; ep: string }
  | { name: 'post'; id: string; ep: string }
  | { name: 'cut'; id: string; ep: string }
  | { name: 'clipEdit'; id: string; n: number }
  | { name: 'partEdit'; id: string; ep: string }
  | { name: 'sync'; id: string; ep: string }
  | { name: 'report'; id: string }
  | { name: 'settings'; section?: SettingsSection };

export const SECTIONS: readonly SettingsSection[] = ['keys', 'captions', 'network', 'notifications', 'presets', 'glossary', 'logo', 'disk'];
export const VIDEO_ID = /^(?:[A-Za-z0-9_-]{11}|local-[a-f0-9]{8}|[a-z]{4,8}-[A-Za-z0-9_]{6,64})(?:-r\d{1,3})?$/;
const HOME: Route = { name: 'home' };

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#/, '').split('/');
  const [a, b, c] = parts;
  switch (a) {
    case '':
    case undefined:
    case 'home':
    case 'now':
      return HOME;
    case 'new':
      return b === undefined ? { name: 'new', step: 'source' } : b === 'look' && parts.length === 2 ? { name: 'new', step: 'look' } : b === 'start' && parts.length === 2 ? { name: 'new', step: 'start' } : HOME;
    case 'library':
      return parts.length === 1 ? { name: 'library' } : HOME;
    case 'schedule':
      if (parts.length === 1) return { name: 'schedule' };
      return parts.length === 2 && b && VIDEO_ID.test(b) ? { name: 'schedule', videoId: b } : HOME;
    case 'analytics':
      return parts.length === 1 ? { name: 'analytics' } : HOME;
    case 'best-times':
      return parts.length === 1 ? { name: 'bestTimes' } : HOME;
    case 'movie': {
      if (!b || !VIDEO_ID.test(b)) return HOME;
      if (parts.length === 2) return { name: 'movie', id: b };
      if (c === 'settings' && parts.length === 3) return { name: 'movieSettings', id: b };
      if (c === 'report' && parts.length === 3) return { name: 'report', id: b };
      if (c === 'lines' && parts.length === 4 && /^ep\d{2}$/.test(parts[3] ?? '')) return { name: 'lines', id: b, ep: parts[3]! };
      if (c === 'check' && parts.length === 4 && /^ep\d{2}$/.test(parts[3] ?? '')) return { name: 'check', id: b, ep: parts[3]! };
      if (c === 'post' && parts.length === 4 && /^ep\d{2}$/.test(parts[3] ?? '')) return { name: 'post', id: b, ep: parts[3]! };
      if (c === 'cut' && parts.length === 4 && /^ep\d{2}$/.test(parts[3] ?? '')) return { name: 'cut', id: b, ep: parts[3]! };
      if (c === 'edit' && parts.length === 4 && /^ep\d{2}$/.test(parts[3] ?? '')) return { name: 'partEdit', id: b, ep: parts[3]! };
      if (c === 'clip' && parts.length === 4 && /^[1-5]$/.test(parts[3] ?? '')) return { name: 'clipEdit', id: b, n: Number(parts[3]) };
      if (c === 'sync' && parts.length === 4 && /^ep\d{2}$/.test(parts[3] ?? '')) return { name: 'sync', id: b, ep: parts[3]! };
      return HOME;
    }
    case 'settings':
      if (parts.length === 1) return { name: 'settings' };
      return parts.length === 2 && SECTIONS.includes(b as SettingsSection) ? { name: 'settings', section: b as SettingsSection } : HOME;
    default:
      return HOME;
  }
}

export function hrefOf(r: Route): string {
  switch (r.name) {
    case 'home':
      return '#home';
    case 'new':
      return r.step === 'source' ? '#new' : `#new/${r.step}`;
    case 'library':
      return '#library';
    case 'schedule':
      return r.videoId ? `#schedule/${r.videoId}` : '#schedule';
    case 'analytics':
      return '#analytics';
    case 'bestTimes':
      return '#best-times';
    case 'movie':
      return `#movie/${r.id}`;
    case 'movieSettings':
      return `#movie/${r.id}/settings`;
    case 'lines':
      return `#movie/${r.id}/lines/${r.ep}`;
    case 'check':
      return `#movie/${r.id}/check/${r.ep}`;
    case 'post':
      return `#movie/${r.id}/post/${r.ep}`;
    case 'cut':
      return `#movie/${r.id}/cut/${r.ep}`;
    case 'clipEdit':
      return `#movie/${r.id}/clip/${r.n}`;
    case 'partEdit':
      return `#movie/${r.id}/edit/${r.ep}`;
    case 'sync':
      return `#movie/${r.id}/sync/${r.ep}`;
    case 'report':
      return `#movie/${r.id}/report`;
    case 'settings':
      return r.section ? `#settings/${r.section}` : '#settings';
  }
}

export const sameRoute = (a: Route, b: Route): boolean => hrefOf(a) === hrefOf(b);
