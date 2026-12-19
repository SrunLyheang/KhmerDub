import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import { uploadCover } from '../../api/upload.js';
import type { CoverStatus, GeminiPrompt, LogoSpot, Platform } from '../../api/types.js';
import { SiteCover } from './SiteCover.js';
import { LogoEditor } from './LogoEditor.js';
import { CropDialog } from './CropDialog.js';
import { GeminiPromptBox } from './GeminiPromptBox.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { Icon } from '../../ui/Icon.js';
import { Select } from '../../ui/Select.js';
import { Switch } from '../../ui/Switch.js';
import { loadSchedule } from '../../state/schedule.js';
import { useAction } from '../../state/useAction.js';

const APPS: { id: Platform; name: string }[] = [{ id: 'facebook', name: 'Facebook' }, { id: 'tiktok', name: 'TikTok' }, { id: 'youtube', name: 'YouTube' }];
const SPOT_NAMES: Record<LogoSpot, string> = { 'top-left': 'Top left', 'top-center': 'Top centre', 'bottom-left': 'Bottom left', 'bottom-center': 'Bottom centre', 'bottom-right': 'Bottom right', none: 'No logo' };

type Shape = 'portrait' | 'landscape';

async function blurFill(landscape: Blob, aspect: number): Promise<Blob> {
  const img = await createImageBitmap(landscape);
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = Math.round(1080 / aspect);
  const ctx = c.getContext('2d')!;
  const tiny = document.createElement('canvas');
  tiny.width = 36;
  tiny.height = Math.max(1, Math.round((36 * c.height) / c.width));
  const t = tiny.getContext('2d')!;
  const cover = Math.max(tiny.width / img.width, tiny.height / img.height);
  t.drawImage(img, (tiny.width - img.width * cover) / 2, (tiny.height - img.height * cover) / 2, img.width * cover, img.height * cover);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tiny, 0, 0, c.width, c.height);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
  ctx.fillRect(0, 0, c.width, c.height);
  const h = (img.height * c.width) / img.width;
  ctx.drawImage(img, 0, (c.height - h) / 2, c.width, h);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Could not make the picture.'))), 'image/jpeg', 0.92));
}

function PictureSlot({ shape, name, use, url, empty, busy, onPick, onCrop, extra }: { shape: Shape; name: string; use: string; url: string | null; empty: string; busy: boolean; onPick: (f: File | null | undefined) => void; onCrop: () => void; extra?: ComponentChildren }) {
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <div class={`cover-slot is-${shape}`}>
      <div class="cover-slot-head">
        <strong>{name}</strong>
        <span class="hint">{use}</span>
      </div>
      <button
        type="button"
        class={`cover-slot-pic ${drag ? 'is-over' : ''}`}
        aria-label={`${url ? 'Replace' : 'Choose'} the ${name.toLowerCase()} picture`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => { e.preventDefault(); setDrag(false); onPick(e.dataTransfer?.files[0]); }}
        disabled={busy}
      >
        {busy ? <span class="spin" aria-hidden="true" /> : url ? <img src={url} alt="" /> : (
          <>
            <Icon name="image" size={24} />
            <span class="hint">{empty}</span>
          </>
        )}
      </button>
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { onPick(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
      <div class="btn-row">
        <Button icon="image" busy={busy} busyLabel="Saving…" onClick={() => input.current?.click()}>{url ? 'Replace' : 'Upload'}</Button>
        {url && <Button kind="ghost" disabled={busy} onClick={onCrop}>Crop</Button>}
        {extra}
      </div>
    </div>
  );
}

export function CoverSection({ videoId, onStory, onChange, showParts = true, preview, perMovie }: { videoId: string; onStory?: () => void; onChange?: () => void; showParts?: boolean; preview?: ComponentChildren; perMovie?: boolean }) {
  const [st, setSt] = useState<CoverStatus | null>(null);
  const [prompt, setPrompt] = useState<GeminiPrompt | null | undefined>(undefined);
  const [story, setStory] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const [crop, setCrop] = useState<{ src: Blob; shape: Shape } | null>(null);
  const [busyShape, setBusyShape] = useState<Shape | null>(null);
  const load = useAction(async () => {
    const c = await api.getCover(videoId);
    setSt(c);
    setPrompt(c.prompt);
    setStory(c.story);
  });
  useEffect(() => void load.run(), [videoId]);
  useEffect(() => onChange?.(), [st?.at, st?.landscapeAt, st?.thumbs.join()]);

  const upload = useAction(async (file: File, shape: Shape) => {
    setBusyShape(shape);
    try {
      setSt(await uploadCover(videoId, file, shape));
    } finally {
      setBusyShape(null);
    }
    void loadSchedule();
    return shape === 'landscape' ? 'Landscape picture saved. YouTube uses it for the full movie.' : 'Cover saved. Each part has its number on it.';
  });
  const pick = (f: File | null | undefined, shape: Shape) => f && setCrop({ src: f, shape });
  const fromLandscape = useAction(async () => {
    const blob = await api.getBlob(api.coverSourceUrl(videoId, st!.landscapeAt, 'landscape'));
    if (!blob) throw new Error('Could not open the landscape picture. Upload it again.');
    const jpeg = await blurFill(blob, st!.aspect ?? 9 / 16);
    await upload.run(new File([jpeg], 'portrait.jpg', { type: 'image/jpeg' }), 'portrait');
  });
  const recrop = useAction(async (shape: Shape) => {
    const blob = await api.getBlob(api.coverSourceUrl(videoId, shape === 'landscape' ? st!.landscapeAt : st!.at, shape === 'landscape' ? 'landscape' : 'source'));
    if (!blob) throw new Error('Could not open the saved picture. Upload it again.');
    setCrop({ src: blob, shape });
  });
  const remove = useAction(async () => {
    setSt(await api.removeCover(videoId));
    void loadSchedule();
    setAsk(false);
    return 'Cover moved to the Trash. Parts post without it.';
  });
  const moveLogo = useAction(async (spot: LogoSpot) => {
    setSt(await api.setLogoSpot(videoId, spot));
    void loadSchedule();
    return 'Logo moved. The covers are made again.';
  });
  const setThumbs = useAction(async (platforms: Platform[]) => {
    setSt(await api.setThumbPlatforms(videoId, platforms));
  });

  return (
    <Card id="cover" title="Cover" class={perMovie ? 'cover-onpost' : undefined} actions={(st?.cover || st?.landscape) && !ask ? <Button kind="danger" icon="trash" onClick={() => setAsk(true)}>Remove</Button> : undefined}>
      {ask && <Confirm text="Remove this movie's cover pictures, portrait and landscape? They go to the Trash, and parts are posted without a cover." yesLabel="Yes, remove" busyLabel="Removing…" busy={remove.busy} onYes={() => void remove.run()} onNo={() => setAsk(false)} error={remove.error} />}
      {crop && (
        <CropDialog
          src={crop.src}
          aspect={crop.shape === 'landscape' ? 16 / 9 : (st?.aspect ?? 9 / 16)}
          title={crop.shape === 'landscape' ? 'Crop the landscape picture' : 'Crop the portrait cover'}
          onCancel={() => setCrop(null)}
          onDone={(jpeg) => { const shape = crop.shape; setCrop(null); void upload.run(new File([jpeg], `${shape}.jpg`, { type: 'image/jpeg' }), shape); }}
        />
      )}
      {!st ? (
        <p class="muted" role="status">Loading…</p>
      ) : (
        <>
          <SiteCover videoId={videoId} hint="The video's own cover, from YouTube or Bilibili. Download it, or use it as the portrait picture after cropping." />
          <div class="cover-slots">
            <PictureSlot shape="portrait" name="Portrait" use="The parts, TikTok and Facebook. Each part gets its number on it." url={st.cover ? api.coverSourceUrl(videoId, st.at) : null} empty="Choose or drop a picture. JPEG, PNG or WebP, up to 15 MB." busy={busyShape === 'portrait'} onPick={(f) => pick(f, 'portrait')} onCrop={() => void recrop.run('portrait')} extra={st.landscape && <Button kind="ghost" icon="sparkles" busy={fromLandscape.busy} busyLabel="Making…" disabled={busyShape !== null} onClick={() => void fromLandscape.run()}>Use landscape, blurred behind</Button>} />
            <PictureSlot shape="landscape" name="Landscape" use="YouTube's thumbnail when it gets a normal video (the full movie, or a one-part movie), 16:9." url={st.landscape ? api.coverSourceUrl(videoId, st.landscapeAt, 'landscape') : null} empty={st.cover ? 'Not uploaded: YouTube uses the portrait cover, cropped to 16:9.' : 'Choose or drop a 16:9 picture.'} busy={busyShape === 'landscape'} onPick={(f) => pick(f, 'landscape')} onCrop={() => void recrop.run('landscape')} />
          </div>
        </>
      )}
      {st && (st.cover || st.landscape) && (
        <>
          <Field label="Thumbnail on" id="cover-apps" group hint="Only the apps switched on get the cover as their thumbnail. The others post without one. A TikTok draft and a YouTube part (a Short) never get one: pick it in the app.">
            <div class="cover-apps">
            {APPS.map((a) => (
              <Switch key={a.id} stateWord={false} id={`cover-app-${a.id}`} label={a.name} checked={st.thumbs.includes(a.id)} disabled={setThumbs.busy} onChange={(on) => void setThumbs.run(on ? [...st.thumbs, a.id] : st.thumbs.filter((x) => x !== a.id))} />
            ))}
            </div>
          </Field>
          {preview}
          {st.cover && st.logo && (
            <Field label="Logo on the cover" id="cover-logo" hint="Pick a spot, or drag the logo below.">
              <Select id="cover-logo" value={typeof st.logo === 'string' ? st.logo : 'custom'} ariaLabel="Logo on the cover" disabled={moveLogo.busy} options={[...st.spots.map((s) => ({ value: s, label: SPOT_NAMES[s] })), ...(typeof st.logo === 'string' ? [] : [{ value: 'custom', label: 'Where I dragged it', disabled: true }])]} onChange={(v) => void moveLogo.run(v as LogoSpot)} />
            </Field>
          )}
          {st.cover && st.logo && st.logo !== 'none' && (
            <Field label="Drag the logo" id="cover-logo-drag" group hint="Drag your logo to where you want it on the cover. Let go to save: the covers are made again.">
              <LogoEditor videoId={videoId} st={st} onSaved={setSt} />
            </Field>
          )}
          {perMovie && <p class="hint cover-permovie">These apply to every part of this movie.</p>}
          {showParts && st.cover && st.parts.length > 1 && <ul class="cover-grid">
            {st.parts.map((p) => (
              <li key={p.ep}>
                {p.image ? <img src={api.coverUrl(videoId, p.ep, st.at)} alt={`${p.title} cover`} loading="lazy" /> : <span class="cover-missing"><Icon name="image" size={20} /></span>}
                <span class="cover-meta">
                  <strong>{p.title}</strong>
                </span>
              </li>
            ))}
          </ul>}
        </>
      )}
      {prompt !== undefined && <GeminiPromptBox videoId={videoId} initial={prompt} savedStory={story} onWritten={onStory} />}
      <ErrorBox message={load.error || upload.error || recrop.error || fromLandscape.error || moveLogo.error || setThumbs.error} />
    </Card>
  );
}
