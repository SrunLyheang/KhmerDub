// The video sites a link may come from. Pure (no Node imports): web/src/logic/links.ts mirrors it. A job id is also a
// folder name. YouTube keeps its bare 11-character id (older jobs); every other site is "<site>-<native id>" with the
// native id in [A-Za-z0-9_]{6,}, so it never has a "-" (the "-rN" suffix stays unambiguous) and is never 11
// characters long (never taken for a YouTube id).

export interface VideoSource {
  id: string;
  url: string;
  site: string;
}

interface Site {
  prefix: string;
  name: string;
  match: (u: URL) => string | null;
  url: (native: string) => string;
}

const YT = /^[A-Za-z0-9_-]{11}$/;
const NATIVE = /^[A-Za-z0-9_]{6,64}$/;
const pathId = (u: URL, hosts: string[], re: RegExp) => (hosts.includes(u.hostname) ? (re.exec(u.pathname)?.[1] ?? null) : null);

export const SITES: Site[] = [
  {
    prefix: '', name: 'YouTube',
    match: (u) => {
      let id: string | null = null;
      if (['www.youtube.com', 'youtube.com', 'm.youtube.com'].includes(u.hostname)) {
        if (/^\/watch\/?$/.test(u.pathname)) id = u.searchParams.get('v');
        else id = /^\/(?:shorts|embed|live|v)\/([^/]+)\/?$/.exec(u.pathname)?.[1] ?? null;
      } else if (u.hostname === 'youtu.be') id = u.pathname.replace(/^\/|\/$/g, '');
      return id && YT.test(id) ? id : null;
    },
    url: (id) => `https://www.youtube.com/watch?v=${id}`,
  },
  {
    prefix: 'bilibili', name: 'Bilibili',
    match: (u) => {
      const id = pathId(u, ['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'], /^\/(?:[a-zA-Z]{2}\/|s\/)?video\/((?:BV|av)[A-Za-z0-9]+)\/?$/);
      const p = Number(u.searchParams.get('p'));
      return id && Number.isInteger(p) && p > 1 ? `${id}_p${p}` : id;
    },
    url: (n) => {
      const [id, p] = n.split('_p');
      return `https://www.bilibili.com/video/${id}${p ? `?p=${p}` : ''}`;
    },
  },
  {
    prefix: 'bilitv', name: 'Bilibili (bilibili.tv)',
    match: (u) => {
      if (!['www.bilibili.tv', 'bilibili.tv', 'm.bilibili.tv', 'www.biliintl.com'].includes(u.hostname)) return null;
      const m = /^\/(?:[a-zA-Z]{2}\/)?(?:video\/(\d+)|play\/(\d+)\/(\d+))\/?$/.exec(u.pathname);
      return m ? (m[1] ?? `${m[2]}_${m[3]}`) : null;
    },
    url: (n) => {
      const [a, ep] = n.split('_');
      return ep ? `https://www.bilibili.tv/en/play/${a}/${ep}` : `https://www.bilibili.tv/en/video/${a}`;
    },
  },
  {
    prefix: 'douyin', name: 'Douyin',
    match: (u) => {
      const id = pathId(u, ['www.douyin.com', 'douyin.com', 'm.douyin.com'], /^\/video\/(\d+)\/?$/) ?? pathId(u, ['www.iesdouyin.com'], /^\/share\/video\/(\d+)\/?$/);
      const modal = ['www.douyin.com', 'douyin.com'].includes(u.hostname) ? u.searchParams.get('modal_id') : null;
      return id ?? (modal && /^\d+$/.test(modal) ? modal : null);
    },
    url: (n) => `https://www.douyin.com/video/${n}`,
  },
  {
    prefix: 'xigua', name: 'Xigua',
    match: (u) => pathId(u, ['www.ixigua.com', 'ixigua.com'], /^\/(?:video\/)?(\d+)\/?$/),
    url: (n) => `https://www.ixigua.com/${n}?wid_try=1`,
  },
  {
    prefix: 'tiktok', name: 'TikTok',
    match: (u) => pathId(u, ['www.tiktok.com', 'tiktok.com', 'm.tiktok.com'], /^\/@[\w.-]*\/video\/(\d+)\/?$/),
    url: (n) => `https://www.tiktok.com/@_/video/${n}`,
  },
  {
    prefix: 'youku', name: 'Youku',
    match: (u) => pathId(u, ['v.youku.com', 'm.youku.com'], /^\/(?:v_show|video)\/id_([A-Za-z0-9]+)=*\.html$/),
    url: (n) => `https://v.youku.com/v_show/id_${n}.html`,
  },
  {
    prefix: 'iqiyi', name: 'iQiyi',
    match: (u) => pathId(u, ['www.iqiyi.com', 'iqiyi.com', 'm.iqiyi.com'], /^\/(v_[a-z0-9]+)\.html$/),
    url: (n) => `https://www.iqiyi.com/${n}.html`,
  },
  {
    prefix: 'weibotv', name: 'Weibo',
    match: (u) => {
      const fid = u.hostname === 'video.weibo.com' && u.pathname === '/show' ? u.searchParams.get('fid') : null;
      const id = fid && /^\d+:[0-9a-f]+$/.test(fid) ? fid : pathId(u, ['weibo.com', 'www.weibo.com'], /^\/tv\/show\/(\d+:[0-9a-f]+)\/?$/);
      return id?.replace(':', '_') ?? null;
    },
    url: (n) => `https://weibo.com/tv/show/${n.replace('_', ':')}`,
  },
  {
    prefix: 'weibo', name: 'Weibo',
    match: (u) => pathId(u, ['weibo.com', 'www.weibo.com'], /^\/(\d+\/[A-Za-z0-9]+)\/?$/)?.replace('/', '_') ?? null,
    url: (n) => `https://weibo.com/${n.replace('_', '/')}`,
  },
];

export const SHORT_HOSTS = ['b23.tv', 'v.douyin.com', 'vm.tiktok.com', 'vt.tiktok.com'];

export const ACCEPTED = 'YouTube, Bilibili (bilibili.com or bilibili.tv), Douyin, Xigua, TikTok, Youku, iQiyi or Weibo';

export function parseVideoUrl(input: string): VideoSource {
  let u: URL;
  try {
    u = new URL(input);
  } catch {
    throw new Error(`not a URL: ${JSON.stringify(input)}`);
  }
  if (u.protocol === 'https:') {
    for (const s of SITES) {
      const native = s.match(u);
      if (native === null) continue;
      if (!s.prefix) return { id: native, url: s.url(native), site: s.name };
      if (NATIVE.test(native)) return { id: `${s.prefix}-${native}`, url: s.url(native), site: s.name };
    }
    if (SHORT_HOSTS.includes(u.hostname)) throw new Error('short share link: open it in the browser and paste the full address from the address bar');
  }
  throw new Error(`only single video links from ${ACCEPTED} are accepted`);
}

export function urlFor(id: string): string | null {
  const dash = id.indexOf('-');
  const s = dash > 0 ? SITES.find((x) => x.prefix === id.slice(0, dash)) : undefined;
  if (s && NATIVE.test(id.slice(dash + 1))) return s.url(id.slice(dash + 1));
  return YT.test(id) ? SITES[0]!.url(id) : null;
}
