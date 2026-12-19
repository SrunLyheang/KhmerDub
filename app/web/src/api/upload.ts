// A file goes to the server as a raw PUT. XMLHttpRequest, because fetch reports no upload progress.
import { ApiError } from './client.js';
import type { CoverStatus, LoadResult, Options, PendingVoice, StartResult, UploadResult } from './types.js';

export type UploadMode = 'cut' | 'single' | 'ready';

export function uploadFile(
  file: File,
  mode: UploadMode,
  options: Options,
  flag: { load?: boolean; testPart?: boolean },
  onProgress: (loaded: number, total: number) => void,
): Promise<UploadResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const extra = flag.load ? '&load=1' : flag.testPart ? '&testPart=1' : '';
    xhr.open('PUT', `/api/upload?name=${encodeURIComponent(file.name)}&mode=${mode}${extra}`);
    xhr.setRequestHeader('Content-Type', file.type.startsWith('video/') ? file.type : 'application/octet-stream');
    xhr.setRequestHeader('X-Options', JSON.stringify(options));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      let j: { ok?: boolean; error?: string } & Record<string, unknown>;
      try {
        j = JSON.parse(xhr.responseText) as typeof j;
      } catch {
        return reject(new ApiError(`upload failed (${xhr.status}): try again`, xhr.status));
      }
      if (!j.ok) return reject(new ApiError(String(j.error ?? 'upload failed'), xhr.status));
      resolve(j as unknown as LoadResult | StartResult);
    };
    xhr.onerror = () => reject(new ApiError('upload failed: connection lost. Is the page server running?', 0));
    xhr.send(file);
  });
}

export async function uploadCover(videoId: string, file: File, shape: 'portrait' | 'landscape' = 'portrait'): Promise<CoverStatus> {
  let r: Response;
  try {
    r = await fetch(`/api/cover?videoId=${encodeURIComponent(videoId)}${shape === 'landscape' ? '&shape=landscape' : ''}`, { method: 'PUT', headers: { 'Content-Type': file.type.startsWith('image/') ? file.type : 'image/jpeg' }, body: file });
  } catch {
    throw new ApiError('upload failed: connection lost. Is the page server running?', 0);
  }
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Partial<CoverStatus>;
  if (!j.ok) throw new ApiError(String(j.error ?? `upload failed (${r.status})`), r.status);
  return { cover: !!j.cover, at: j.at ?? null, logo: j.logo ?? null, spots: j.spots ?? [], thumbs: j.thumbs ?? [], aspect: j.aspect ?? null, parts: j.parts ?? [], landscape: !!j.landscape, landscapeAt: j.landscapeAt ?? null };
}

export async function uploadVoice(file: File, cut: { from: string; to: string }): Promise<PendingVoice> {
  const q = new URLSearchParams({ lang: 'km', ...(cut.from.trim() ? { from: cut.from.trim() } : {}), ...(cut.to.trim() ? { to: cut.to.trim() } : {}) });
  let r: Response;
  try {
    r = await fetch(`/api/voice?${q}`, { method: 'PUT', headers: { 'Content-Type': /^(audio|video)\//.test(file.type) ? file.type : 'application/octet-stream' }, body: file });
  } catch {
    throw new ApiError('upload failed: connection lost. Is the page server running?', 0);
  }
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; pending?: PendingVoice };
  if (!j.ok || !j.pending) throw new ApiError(String(j.error ?? `upload failed (${r.status})`), r.status);
  return j.pending;
}

export async function uploadLogo(file: File): Promise<void> {
  let r: Response;
  try {
    r = await fetch('/api/logo', { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: file });
  } catch {
    throw new ApiError('upload failed: connection lost. Is the page server running?', 0);
  }
  const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!j.ok) throw new ApiError(String(j.error ?? `upload failed (${r.status})`), r.status);
}
