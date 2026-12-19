import type { Platform, ScheduleData, TiktokMode } from '../../web/src/api/types.js';

export interface PostFields {
  at?: string;
  platforms?: Platform[];
  tiktok?: TiktokMode | null;
  ytNoMusic?: boolean;
  ytShort?: boolean;
  ytLong?: boolean;
  fbDraft?: boolean;
  ytDraft?: boolean;
  ytFirst?: boolean;
  ai?: boolean;
  caption?: string;
  captions?: Partial<Record<Platform, string>>;
  speed?: string;
  immediate?: boolean;
}

export interface ScheduleRoutes {
  'GET /api/schedule': { req: void; res: ScheduleData };
  'POST /api/schedule/add': { req: { videoId: string; ep: string } & PostFields; res: ScheduleData & { postId: string } };
  'POST /api/schedule/change': { req: { id: string } & PostFields; res: ScheduleData };
  'POST /api/schedule/remove': { req: { id: string }; res: ScheduleData };
  'POST /api/schedule/confirm': { req: { tiktok?: TiktokMode; only?: string[] }; res: ScheduleData & { queued: number } };
}

// What a route's handler in server.ts must answer: the route's res, with ok: true (client.ts call checks it).
export type Answer<K extends keyof ScheduleRoutes> = { status: 200; body: ScheduleRoutes[K]['res'] & { ok: true } };
