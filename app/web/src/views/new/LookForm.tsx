import type { ComponentChildren } from 'preact';
import { createContext } from 'preact';
import { useContext, useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../../ui/Icon.js';
import { prefs } from '../../state/prefs.js';
import { OPEN_SECTION } from '../../state/scroll.js';
import { findPicture, getMusic, type MusicList } from '../../api/client.js';
import { isFreeTrack, moodCounts, MOODS, musicGroups, trackLabel } from '../../logic/musicGroups.js';
import { TrackMoods } from './TrackMoods.js';
import type { Crop, Engine, Fx, EpisodePresets, Language, LogoCorner, Models, Options, TargetLanguage, Translator, VoiceRole } from '../../api/types.js';
import { ENGINES, ENGINE_MODELS, LANGUAGES, TRANSLATORS, engineLabel, languageLabel, shortLabel, translatorLabel } from '../../logic/catalog.js';
import { signed } from '../../logic/format.js';
import { effectOf, splitLength, stepTag, type LookGroup } from '../../logic/lookEffects.js';
import { LOOK_TILES, lookOf, withLook, type LookValue } from '../../logic/templates.js';
import { benchLine } from '../../logic/engineBench.js';
import { BLUR_STRENGTHS, LENGTH_LABELS, MY_VOICE, TARGET_CHOICES, VOICE_CHOICES, bandFromCrop, bandToCrop, chineseOnWhisper, lengthPresetOf, withSourceLanguage, withSubtitlesOnly, optionErrors, summaryRows, targetName, targetOf, withTarget, zoomFactor } from '../../logic/options.js';
import { YourVoice } from './YourVoice.js';
import { Callout } from '../../ui/Callout.js';
import { Card } from '../../ui/Card.js';
import { Choice } from '../../ui/Choice.js';
import { Disclosure } from '../../ui/Disclosure.js';
import { Effect } from '../../ui/Effect.js';
import { Field } from '../../ui/Field.js';
import { Button } from '../../ui/Button.js';
import { Pill } from '../../ui/Pill.js';
import { Segmented } from '../../ui/Segmented.js';
import { Select } from '../../ui/Select.js';
import { Slider } from '../../ui/Slider.js';
import { Switch } from '../../ui/Switch.js';
import { useAction } from '../../state/useAction.js';
import { KeyStatus } from './KeyStatus.js';
import { SampleArt } from './SampleArt.js';
import { NumField } from './NumField.js';
import type { StripFinder } from './useStripFinder.js';

const miniFrame = (kind: 'none' | 'blur' | 'cover' | 'zoom' | 'crop') => (
  <span class={`mini mini-${kind}`}>
    <span class="bar">
      <span class="dash" />
      <span class="dash" />
      <span class="dash" />
    </span>
  </span>
);
const styleArt = (kind: 'outline' | 'box') => (
  <span class={`sty sty-${kind}`} lang="km">
    <span>កខ Aa</span>
  </span>
);
const glyph = (text: string) => <span class="glyph">{text}</span>;

export interface LookFormProps {
  options: Options;
  onChange: (o: Options) => void;
  models: Models | null;
  presets: EpisodePresets;
  finder: StripFinder | null;
  lengthLock?: 'cut' | 'single-only';
  videoId?: string;
  onShowOriginal?: () => void;
  onStripTouched: () => void;
  boxes?: boolean;
}

type SecProps = { id: string; title: ComponentChildren; actions?: ComponentChildren; fold: string; forceOpen?: boolean; children: ComponentChildren };
const BoxCtx = createContext<{ open: string | null; setOpen: (id: string | null) => void } | null>(null);
const BOX_ORDER: Record<string, number> = { 'look-target': 1, 'look-voice': 2, 'look-subtitles': 3, 'look-hide': 4, 'look-crop': 5, 'look-fx': 6, 'look-sound': 7, 'look-length': 8, 'look-speech': 9 };

function BoxSec({ id, title, actions, fold, forceOpen, children }: SecProps) {
  const ctx = useContext(BoxCtx)!;
  const isOpen = ctx.open === id;
  useEffect(() => {
    if (forceOpen && ctx.open !== id) ctx.setOpen(id);
    // Only when the error appears eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceOpen]);
  const close = () => {
    ctx.setOpen(null);
    document.getElementById(`box-${id}`)?.focus();
  };
  return (
    <>
      <button type="button" id={`box-${id}`} class={`lookbox${isOpen ? ' is-open' : ''}${forceOpen ? ' has-error' : ''}`} style={{ order: BOX_ORDER[id] ?? 50 }} aria-expanded={isOpen} aria-controls={`card-${id}`} onClick={() => (isOpen ? ctx.setOpen(null) : ctx.setOpen(id))}>
        <span class="mono-label">{title}</span>
        <span class="lookbox-val">{forceOpen && <Icon name="alert" size={14} />}{fold}</span>
        {actions && <span class="lookbox-tags">{actions}</span>}
      </button>
      {isOpen && (
        <section class="card lookeditor" id={`card-${id}`} aria-labelledby={id} style={{ order: 100 }} onKeyDown={(e) => { if (e.key === 'Escape' && !(e.target instanceof HTMLSelectElement)) { e.stopPropagation(); close(); } }}>
          <header class="card-head">
            <h3 id={id} tabIndex={-1}>{title}</h3>
            <div class="card-actions">
              {actions}
              <Button kind="ghost" size="sm" icon="x" ariaLabel={`Close ${typeof title === 'string' ? title : 'this box'}`} onClick={close} />
            </div>
          </header>
          {children}
        </section>
      )}
    </>
  );
}

function useBoxes(on: boolean) {
  const [open, setOpenState] = useState<string | null>(() => (on ? prefs.lookBox() : null));
  const setOpen = (id: string | null) => {
    setOpenState(id);
    prefs.setLookBox(id);
  };
  useEffect(() => {
    if (!on) return;
    const h = (e: Event) => setOpen((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN_SECTION, h);
    return () => window.removeEventListener(OPEN_SECTION, h);
  }, [on]);
  return { open, setOpen };
}

const explain = (what: string, when: string) => (
  <>
    {what}
    <span class="hint-when"><b>Best when:</b> {when}</span>
  </>
);

const lookHint = (v: LookValue) =>
  v === 'classic' ? 'Classic: white text with a dark edge. Lighter on the picture.'
  : v === 'darkBox' ? 'Dark box: white text on a dark box. Easiest to read, and it also hides any text under it.'
  : `${LOOK_TILES.find((t) => t.value === v)!.label}: ${LOOK_TILES.find((t) => t.value === v)!.hint}. Colours and edge only: where the lines sit is set below.`;

const pctOf = (n: number) => Math.round(n * 100);
const AI_MUSIC = '__ai__';
function AiMusicHint({ tracks }: { tracks: MusicList }) {
  const c = moodCounts(tracks);
  const none = MOODS.filter((k) => c[k] === 0);
  const total = tracks.files.filter((f) => isFreeTrack(f, tracks) && (tracks.moods?.[f]?.moods.length ?? 0) > 0).length;
  if (total === 0) return <p class="hint is-error">No safe-to-post track has moods yet: add tracks to app/music/ and mark them free, or the part fails at the music step.</p>;
  return (
    <p class="hint">
      DeepSeek reads each part, splits it by mood, and puts a safe-to-post track under each scene ({total} to choose from).
      {none.length > 0 && ` No track for: ${none.join(', ')}; those scenes get the nearest mood.`}
    </p>
  );
}
const summaryOf = (o: Options) => `${shortLabel(engineLabel(o.recognition.engine))} · ${languageLabel(o.recognition.sourceLanguage)} → ${targetName(o)} · ${shortLabel(translatorLabel(o.translation.engine))}`;

const FX_WORDS: Record<string, string> = { deband: 'smooth dark scenes', fill: 'blur-fill tall', landscape: 'blur-fill wide', bars: 'cinema bars', fade: 'fade in' };
function fxSummary(sub: Options['subtitles']): string {
  const on = [sub.flip ? 'flipped' : '', sub.keep60 ? '60 fps' : '', ...Object.entries(sub.fx ?? {}).map(([k, v]) => (v === true ? FX_WORDS[k] ?? k : typeof v === 'string' ? (k === 'grade' ? `${v} colour` : k === 'clean' || k === 'texture' || k === 'light' ? v : `${k} ${v}`) : ''))].filter(Boolean);
  return on.length ? on.join(' · ') : 'None';
}

export function LookForm({ options, onChange, models, presets, finder, lengthLock, videoId, onStripTouched, onShowOriginal, boxes = false }: LookFormProps) {
  const o = options;
  const box = useBoxes(boxes);
  const Sec = boxes ? BoxSec : Card;
  const update = (fn: (draft: Options) => void) => {
    const next = structuredClone(options);
    fn(next);
    onChange(next);
  };
  const errors = optionErrors(o);
  const langError = errors.find((e) => e.field === 'language')?.message;
  const lenError = errors.find((e) => e.field === 'episodes')?.message;
  const hideError = errors.find((e) => e.field === 'hide')?.message;
  const voiceError = errors.find((e) => e.field === 'voice')?.message;
  const mine = o.voice.role === MY_VOICE;
  const T = targetName(o);
  const setFx = (key: keyof Fx, value: unknown) => update((d) => {
    const fx: Record<string, unknown> = { ...d.subtitles.fx };
    if (value === undefined) delete fx[key]; else fx[key] = value;
    if (Object.keys(fx).length) d.subtitles.fx = fx as Fx; else delete d.subtitles.fx;
  });
  const sum = Object.fromEntries(summaryRows(o, { presets }).map((r) => [r.key, r.text])) as Record<string, string>;
  const tag = (g: LookGroup) => <Pill tone="accent">{stepTag(g)}</Pill>;
  const fx = (g: LookGroup) => <Effect>{effectOf(g, o)}</Effect>;
  const sub = o.subtitles;
  const onStrip = sub.hide === 'blur' || sub.hide === 'cover';
  const look = lookOf(sub);
  const lang = targetOf(o);
  const auto = o.voice.mode === 'auto';
  const preset = lengthPresetOf(o.episodes, presets);
  const [tracks, setTracks] = useState<MusicList>({ files: [], free: [], popular: [] });
  // The answer waits while new tracks are measured (about 1 s each, once), so say so instead of "no music".
  const [musicLoading, setMusicLoading] = useState(true);
  useEffect(() => void getMusic().then(setTracks).catch(() => {}).finally(() => setMusicLoading(false)), []);
  const groups = musicGroups(tracks);
  const music = o.audio.music;
  const own = music && 'file' in music ? music : undefined;
  const aiMusic = music && 'auto' in music ? music : undefined;
  const [lastMusicVolume, setLastMusicVolume] = useState(music?.volume ?? 0.15);
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const musicVol = music?.volume ?? lastMusicVolume;
  useEffect(() => { if (player.current) player.current.volume = musicVol; }, [musicVol]);
  useEffect(() => { player.current?.pause(); setPlaying(false); }, [own?.file]);
  useEffect(() => () => player.current?.pause(), []);
  const togglePreview = () => {
    const a = player.current;
    if (!a || !own) return;
    if (playing) return a.pause();
    a.volume = musicVol;
    void a.play().catch(() => setPlaying(false));
  };
  const [customOpen, setCustomOpen] = useState(preset === 'custom');
  const modelList = models?.[o.recognition.engine] ?? ENGINE_MODELS[o.recognition.engine].map((name) => ({ name, downloaded: null as boolean | null }));
  const pick = modelList.find((m) => m.name === o.recognition.model);
  const zoom = zoomFactor(sub.band);
  const step = sub.blurStrength === undefined ? 1 : BLUR_STRENGTHS.reduce((best, v, i) => (Math.abs(v - sub.blurStrength!) < Math.abs(BLUR_STRENGTHS[best]! - sub.blurStrength!) ? i : best), 0);
  const setStep = (i: number) => {
    finder?.strengthTouched();
    update((d) => void (d.subtitles.blurStrength = BLUR_STRENGTHS[i]));
  };
  const hideChoices = [
    { value: 'none' as const, label: 'Off', hint: 'Leave it as it is', art: miniFrame('none') },
    { value: 'blur' as const, label: 'Blur', hint: 'Smudge the text', art: miniFrame('blur') },
    { value: 'cover' as const, label: 'Cover', hint: 'Put a bar over it', art: miniFrame('cover') },
    { value: 'zoom' as const, label: 'Zoom past it', hint: 'Zoom until it is out', art: miniFrame('zoom'), disabled: zoom === null && sub.hide !== 'zoom' },
    ...(sub.hide === 'crop' ? [{ value: 'crop' as const, label: 'Crop', hint: 'Cut at the strip', art: miniFrame('crop') }] : []),
  ];
  const lengthDisabled = lengthLock !== undefined;
  const readOn = [sub.balanced && 'even lines', sub.hold && 'longer on screen', sub.raised && 'above TikTok caption'].filter(Boolean).join(' · ');
  const raisedWhy = !sub.burn ? undefined : onStrip ? `Not needed: with Blur or Cover the ${T} lines sit on the strip.` : sub.position === 'top' ? `Not needed: the ${T} lines are at the top.` : undefined;

  const latest = useRef({ options, onChange });
  latest.current = { options, onChange };
  const findSeq = useRef(0);
  const [looking, setLooking] = useState(false);
  useEffect(() => void (findSeq.current++, setLooking(false)), [videoId]);
  const putBox = (box: Crop): boolean => {
    const next = structuredClone(latest.current.options);
    let outside = false;
    if (!next.subtitles.crop) {
      const moved = bandToCrop(next.subtitles.band, box);
      if (moved) next.subtitles.band = moved;
      else if (next.subtitles.hide !== 'none') {
        next.subtitles.hide = 'none';
        outside = true;
      }
    }
    next.subtitles.crop = box;
    latest.current.onChange(next);
    return outside;
  };
  const stripAfterBox = useRef(false);
  useEffect(() => {
    if (!stripAfterBox.current) return;
    stripAfterBox.current = false;
    finder?.again();
    // Only a new picture box eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sub.crop]);
  const find = useAction(async () => {
    if (!videoId) throw new Error('Pick a movie first.');
    const n = ++findSeq.current;
    const r = await findPicture(videoId);
    if (n !== findSeq.current) return;
    if (!r.ok) throw new Error(r.error);
    stripAfterBox.current = true;
    return putBox(r.crop) ? 'The Chinese-text strip was outside the picture box, so hiding is off.' : `Found the picture in ${r.frames} of 12 frames. Move the box if it is not right.`;
  });
  const searchToken = useRef(0); // An older search finishing must not switch off a newer one's "looking"
  const search = () => {
    const token = ++searchToken.current;
    setLooking(true);
    void find.run().then(() => void (searchToken.current === token && setLooking(false)));
  };
  const drawByHand = () => {
    find.clearError();
    putBox({ x: 0.05, y: 0.3, w: 0.9, h: 0.4 });
    onShowOriginal?.();
  };
  const setBand = (top: number, height: number) => update((d) => void (d.subtitles.band = { top: top / 100, height: height / 100 }));

  return (
    <BoxCtx.Provider value={box}>
    <div class={`lookform${boxes ? ' is-boxes' : ''}`}>
      <Sec id="look-target" title="Language of the episodes" actions={tag('target')} fold={targetOf(o) === 'km' ? 'Khmer voice and Khmer text' : 'English voice and English text'} forceOpen={!!errors.find((e) => e.field === 'language' && targetOf(o) === 'en')}>
        <p class="hint card-intro">The language of the dub and the subtitles. Khmer is the usual choice.</p>
        <Field group id="target" label="Make the episodes in" jargon="Target Language" error={errors.find((e) => e.field === 'language' && targetOf(o) === 'en' && o.recognition.sourceLanguage === 'en')?.message}>
          <Choice
            name="target"
            label="Make the episodes in"
            value={targetOf(o)}
            onChange={(v) => onChange(withTarget(o, v as TargetLanguage))}
            options={TARGET_CHOICES.map((c) => ({ ...c, hint: c.value === 'km' ? 'Khmer voice and Khmer text' : 'English voice and English text', art: glyph(c.value === 'km' ? 'ខ' : 'En') }))}
          />
        </Field>
        {fx('target')}
      </Sec>

      <Sec id="look-subtitles" title={`${T} subtitles`} actions={tag('subtitles')} fold={sum.subtitles ?? ''}>
        <p class="hint card-intro">{`The ${T} text viewers read. Every change here shows on the preview frame.`}</p>
        <Switch id="burn" checked={sub.burn} disabled={!!o.voice.off} label={`Burn ${T} subtitles into the picture`} hint={sub.burn ? `The ${T} lines become part of the video, so they show on every app and phone.` : `Off: the video has the ${T} voice only, no ${T} text.`} onChange={(v) => update((d) => { d.subtitles.burn = v; if (!v) { delete d.audio.cutPauses; delete d.audio.speedPauses; } })} />
        <Field group id="sub-style" label="Look" hint={lookHint(look)}>
          <Choice
            name="sub-style"
            label="Look"
            value={look}
            disabled={!sub.burn}
            onChange={(v) => onChange(withLook(options, v))}
            options={LOOK_TILES.map((t) => ({ value: t.value, label: t.label, hint: t.hint, art: <SampleArt id={t.value} lang={lang} fallback={styleArt(t.value === 'darkBox' ? 'box' : 'outline')} /> }))}
          />
        </Field>
        <Field group id="sub-pos" label="Position" hint={onStrip ? `On the strip: the ${T} lines sit on the hidden strip.` : undefined}>
          <Segmented name="sub-pos" label="Position" value={sub.position} disabled={!sub.burn || onStrip} onChange={(v) => update((d) => void (d.subtitles.position = v))} options={[{ value: 'bottom', label: 'Bottom' }, { value: 'top', label: 'Top' }]} />
        </Field>
        <Field group id="sub-size" label="Text size" hint="Auto: bigger on landscape, where the frame is short; the usual size on portrait.">
          <Segmented name="sub-size" label="Text size" value={sub.textSize ?? 'auto'} disabled={!sub.burn} onChange={(v) => update((d) => void (d.subtitles.textSize = v))} options={[{ value: 'auto', label: 'Auto' }, { value: 'big', label: 'Big' }, { value: 'huge', label: 'Huge' }]} />
        </Field>
        <Disclosure id="readable" label="Easier to read" summary={!sub.burn ? `needs Burn ${T} subtitles on` : readOn || 'none on'}>
          <Switch
            id="sub-balanced"
            checked={!!sub.balanced}
            disabled={!sub.burn}
            label="Even line lengths"
            hint={explain(`When a ${T} line needs two rows, both rows get about the same length and break where a phrase ends, instead of one full row with a single word left alone underneath.`, 'lines are long, especially on vertical (phone) videos.')}
            onChange={(v) => update((d) => void (v ? (d.subtitles.balanced = true) : delete d.subtitles.balanced))}
          />
          <Switch
            id="sub-hold"
            checked={!!sub.hold}
            disabled={!sub.burn}
            label="Give fast lines time to be read"
            hint={explain('A line that would flash by stays on screen a little longer, into the pause after it, and the text no longer blinks off for a moment between two close lines. It never covers the next line, and the voice timing does not change.', 'the dialogue is quick and lines vanish before you can read them.')}
            onChange={(v) => update((d) => void (v ? (d.subtitles.hold = true) : delete d.subtitles.hold))}
          />
          <Switch
            id="sub-raised"
            checked={!!sub.raised}
            disabled={!sub.burn || onStrip || sub.position === 'top'}
            label="Keep clear of TikTok's caption"
            hint={raisedWhy ?? explain('On vertical videos, bottom lines move up, out of the area where TikTok, Reels and Shorts show the caption, username and buttons. Horizontal videos stay as they are.', 'you post vertical parts to TikTok, Reels or Shorts.')}
            onChange={(v) => update((d) => void (v ? (d.subtitles.raised = true) : delete d.subtitles.raised))}
          />
        </Disclosure>
        <Field id="sub-logo" label="Your logo" hint={sub.burn ? 'The logo from Settings → Logo, small and see-through, in this corner of every part. On the covers it goes where you put it (Cover section).' : 'Burned in with the subtitles: turn them on to add the logo.'}>
          <Select
            id="sub-logo"
            value={sub.logo ?? 'off'}
            disabled={!sub.burn}
            onChange={(v) => update((d) => void (v === 'off' ? delete d.subtitles.logo : (d.subtitles.logo = v as LogoCorner)))}
            options={[{ value: 'off', label: 'Off' }, { value: 'top-left', label: 'Top left' }, { value: 'top-right', label: 'Top right' }, { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' }]}
          />
        </Field>
        {/* Unit 106: one text on every part; {n} becomes the part's number. Dragged on the preview to move it. */}
        <Field id="sub-overlay" label="Text on every part" hint={sub.burn ? 'Shown the whole time on every part. Write {n} for the part number, e.g. ភាគ {n}. Drag it on the preview to move it.' : 'Burned in with the subtitles: turn them on to add a text.'}>
          <input
            id="sub-overlay"
            type="text"
            maxLength={200}
            placeholder="ភាគ {n}"
            autocomplete="off"
            disabled={!sub.burn}
            value={sub.overlay?.text ?? ''}
            onInput={(e) => {
              const text = e.currentTarget.value;
              update((d) => void (text.trim() ? (d.subtitles.overlay = { ...(d.subtitles.overlay ?? { x: 0.5, y: 0.12, size: 'big', colour: 'yellow', box: true }), text }) : delete d.subtitles.overlay));
            }}
          />
        </Field>
        {sub.overlay && sub.burn && (
          <>
            <Segmented name="sub-overlay-size" label="Size" value={sub.overlay.size} options={[{ value: 'small', label: 'Small' }, { value: 'normal', label: 'Normal' }, { value: 'big', label: 'Big' }, { value: 'huge', label: 'Huge' }]} onChange={(v) => update((d) => void (d.subtitles.overlay!.size = v))} />
            <Segmented name="sub-overlay-colour" label="Colour" value={sub.overlay.colour} options={[{ value: 'white', label: 'White' }, { value: 'yellow', label: 'Yellow' }, { value: 'red', label: 'Red' }, { value: 'cyan', label: 'Cyan' }, { value: 'green', label: 'Green' }]} onChange={(v) => update((d) => void (d.subtitles.overlay!.colour = v))} />
            <Switch id="sub-overlay-box" checked={sub.overlay.box} label="Dark box behind it" onChange={(v) => update((d) => void (d.subtitles.overlay!.box = v))} />
          </>
        )}
        {fx('subtitles')}
      </Sec>

      <Sec id="look-fx" title="Picture effects" fold={fxSummary(sub)}>
        <p class="hint card-intro">Small changes to the picture itself. The {T} lines and logo are added after, so they are not affected.</p>
        <Switch id="flip" checked={!!sub.flip} label="Flip the picture left to right" hint={`Mirrors the video only. The ${T} lines and the logo are added after, so they still read the right way.`} onChange={(v) => update((d) => void (v ? (d.subtitles.flip = true) : delete d.subtitles.flip))} />
        <Switch id="keep60" checked={!!sub.keep60} label="Keep 60 fps" hint="Off: a 60 fps video is made at 30 fps, which renders about twice as fast and looks the same for most AI films. On: keeps every frame (slower)." onChange={(v) => update((d) => void (v ? (d.subtitles.keep60 = true) : delete d.subtitles.keep60))} />
        <Switch id="fx-deband" checked={!!sub.fx?.deband} label="Smooth banding in dark scenes" hint="Removes the faint stripes and blocks in dark skies and shadows. Edges and detail are kept." onChange={(v) => setFx('deband', v ? true : undefined)} />
        <Switch id="fx-fill" checked={!!sub.fx?.fill} label="Blur-fill a wide video into a tall frame" hint="Fits a 16:9 video to a phone screen: the picture in the middle, a blurred copy of it above and below. The lines go in the blurred area." onChange={(v) => setFx('fill', v ? true : undefined)} />
        <Switch id="fx-landscape" checked={!!sub.fx?.landscape} label="Blur-fill a tall video into a wide frame" hint="Turns a portrait video into 16:9: the picture in the middle, a blurred copy of it on the left and right. A video that is already wide is left alone." onChange={(v) => setFx('landscape', v ? true : undefined)} />
        <Field group id="fx-grade" label="Color grade">
          <Segmented name="fx-grade" label="Color grade" value={sub.fx?.grade ?? 'off'} onChange={(v) => setFx('grade', v === 'off' ? undefined : v)} options={[{ value: 'off', label: 'Off' }, { value: 'auto', label: 'Auto' }, { value: 'warm', label: 'Warm' }, { value: 'cool', label: 'Cool' }, { value: 'vivid', label: 'Vivid' }, { value: 'cinematic', label: 'Cinematic' }, { value: 'bw', label: 'B&W' }, { value: 'sepia', label: 'Sepia' }, { value: 'shift', label: 'Hue shift' }]} />
        </Field>
        <Field group id="fx-light" label="Brightness">
          <Segmented name="fx-light" label="Brightness" value={sub.fx?.light ?? 'off'} onChange={(v) => setFx('light', v === 'off' ? undefined : v)} options={[{ value: 'off', label: 'Off' }, { value: 'brighter', label: 'Brighter' }, { value: 'darker', label: 'Darker' }]} />
        </Field>
        <Field group id="fx-punch" label="Punch-in">
          <Segmented name="fx-punch" label="Punch-in" value={sub.fx?.punch ?? 'off'} onChange={(v) => setFx('punch', v === 'off' ? undefined : v)} options={[{ value: 'off', label: 'Off' }, { value: 'small', label: 'Small' }, { value: 'big', label: 'Big' }, { value: 'huge', label: 'Huge' }]} />
        </Field>
        <Field group id="fx-tilt" label="Tilt">
          <Segmented name="fx-tilt" label="Tilt" value={sub.fx?.tilt ?? 'off'} onChange={(v) => setFx('tilt', v === 'off' ? undefined : v)} options={[{ value: 'off', label: 'Off' }, { value: 'small', label: 'Small' }, { value: 'big', label: 'Big' }]} />
        </Field>
        <Switch id="fx-bars" checked={!!sub.fx?.bars} label="Cinema bars" hint="Black bars at the top and bottom, a widescreen look." onChange={(v) => setFx('bars', v ? true : undefined)} />
        <Switch id="fx-fade" checked={!!sub.fx?.fade} label="Fade in" hint="The video comes up from black over the first half second." onChange={(v) => setFx('fade', v ? true : undefined)} />
        <Field group id="fx-clean" label="Sharpen or denoise">
          <Segmented name="fx-clean" label="Sharpen or denoise" value={sub.fx?.clean ?? 'off'} onChange={(v) => setFx('clean', v === 'off' ? undefined : v)} options={[{ value: 'off', label: 'Off' }, { value: 'sharpen', label: 'Sharpen' }, { value: 'denoise', label: 'Denoise' }]} />
        </Field>
        <Field group id="fx-texture" label="Vignette, grain or glow">
          <Segmented name="fx-texture" label="Vignette or film grain" value={sub.fx?.texture ?? 'off'} onChange={(v) => setFx('texture', v === 'off' ? undefined : v)} options={[{ value: 'off', label: 'Off' }, { value: 'vignette', label: 'Vignette' }, { value: 'grain', label: 'Grain' }, { value: 'glow', label: 'Glow' }, { value: 'film', label: 'Film' }]} />
        </Field>
        <Field group id="fx-border" label="Border">
          <Segmented name="fx-border" label="Border" value={sub.fx?.border ?? 'off'} onChange={(v) => setFx('border', v === 'off' ? undefined : v)} options={[{ value: 'off', label: 'Off' }, { value: 'white', label: 'White' }, { value: 'black', label: 'Black' }, { value: 'gold', label: 'Gold' }]} />
        </Field>
      </Sec>

      <Sec id="look-crop" title="Black bars" actions={tag('bars')} fold={sub.crop ? 'Cut down to the picture' : 'Off'}>
        <p class="hint card-intro">Some films sit in the middle of a tall black frame, with a label above. Cut the video down to the picture only.</p>
        <Switch
          id="crop"
          checked={!!sub.crop || looking}
          disabled={!videoId}
          label="Cut the video to the picture"
          hint={looking && !sub.crop ? 'Looking for the picture…' : sub.crop ? 'Switch the preview to Original and drag the box if the label is still in.' : videoId ? undefined : 'Pick a movie first.'}
          onChange={(v) => {
            if (!v) {
              findSeq.current++;
              searchToken.current++;
              setLooking(false);
              return update((d) => {
                if (d.subtitles.crop) d.subtitles.band = bandFromCrop(d.subtitles.band, d.subtitles.crop);
                delete d.subtitles.crop;
              });
            }
            search();
          }}
        />
        {sub.crop && (
          <div class="btn-row">
            <Button kind="link" icon="search" busy={find.busy} busyLabel="Looking…" onClick={() => void find.run()}>Find the picture again</Button>
          </div>
        )}
        {find.error && <p class="field-error" role="alert">{find.error}</p>}
        {find.error && !sub.crop && (
          <div class="btn-row">
            <Button kind="link" onClick={drawByHand}>Draw it by hand</Button>
          </div>
        )}
        {fx('bars')}
      </Sec>

      <Sec id="look-hide" title="Subtitles already in the picture" actions={tag('hide')} fold={sum.hide ?? ''} forceOpen={!!hideError}>
        {o.voice.off ? (
          <p class="hint card-intro">Subtitles only keeps the Chinese line. Mark the Chinese line: the {T} line goes just below it (or just above, when there is no room).</p>
        ) : (
          <>
            <p class="hint card-intro">Many films already have Chinese text burned into the picture. Hide it so it does not clash with the {T} lines.</p>
            <Choice
              name="hide"
              label="Subtitles already in the picture"
              value={sub.hide}
              options={hideChoices}
              onChange={(v) => update((d) => void (d.subtitles.hide = v))}
            />
          </>
        )}
        {zoom === null && sub.hide !== 'zoom' && sub.hide !== 'none' && <p class="hint">Zoom past it: the text is too far from the edge, zooming would cut too much.</p>}
        {hideError && <p class="field-error" role="alert">{hideError}</p>}
        {sub.hide === 'blur' && (
          <>
            <div class="findline">
              <p class="hint">
                Blur strength: <b>{finder?.manualStrength ? 'Set by hand' : sub.blurStrength === undefined ? 'Standard' : 'Auto'}</b>{!finder?.manualStrength && sub.blurStrength !== undefined ? ' (set for this movie)' : ''}
              </p>
              <Button kind="link" disabled={step <= 0} onClick={() => setStep(step - 1)}>Softer</Button>
              <Button kind="link" disabled={step >= BLUR_STRENGTHS.length - 1} onClick={() => setStep(step + 1)}>Stronger</Button>
              {finder?.manualStrength && <Button kind="link" onClick={finder.autoStrength}>Auto</Button>}
            </div>
            {finder?.tooStrong && <p class="hint">Strong text: even the strongest blur leaves some edges. Cover hides it fully.</p>}
            <Switch id="glow" checked={!!sub.glow} disabled={!sub.burn} label={`Darken behind the ${T} lines`} hint={explain(`A soft dark glow behind each ${T} line, so it stays easy to read on top of the blur.`, 'the blurred strip is bright, like sky, snow or white walls.')} onChange={(v) => update((d) => void (v ? (d.subtitles.glow = true) : delete d.subtitles.glow))} />
          </>
        )}
        {sub.hide === 'cover' && (
          <Field group id="cover" label="Cover look">
            <Segmented name="cover" label="Cover look" value={sub.cover} onChange={(v) => update((d) => void (d.subtitles.cover = v))} options={[{ value: 'solid', label: 'Solid bar' }, { value: 'frosted', label: 'Frosted' }, { value: 'frostedSoft', label: 'Frosted soft' }]} />
          </Field>
        )}
        {(sub.hide !== 'none' || o.voice.off) && (
          <>
            {finder && (
              <div class="findline">
                <Button icon="search" busy={finder.finding} busyLabel="Looking…" onClick={finder.again}>Find the subtitles again</Button>
                <p class="hint" role="status" aria-live="polite">
                  {finder.state.phase === 'found' && `Found subtitle text in ${finder.state.frames} of 12 frames. Adjust the strip if needed.`}
                  {finder.state.phase === 'failed' && finder.state.message}
                </p>
              </div>
            )}
            <Field id="band-top" label="Strip from top">
              <Slider id="band-top" min={0} max={97} step={1} value={pctOf(sub.band.top)} disabled={finder?.finding} format={(v) => `${v}%`} onPointerDown={onStripTouched} onChange={(v) => { onStripTouched(); setBand(Math.min(v, 100 - pctOf(sub.band.height)), pctOf(sub.band.height)); }} />
            </Field>
            <Field id="band-height" label="Strip height" hint="A tall strip pulls its top up.">
              <Slider id="band-height" min={3} max={50} step={1} value={pctOf(sub.band.height)} disabled={finder?.finding} format={(v) => `${v}%`} onPointerDown={onStripTouched} onChange={(v) => { onStripTouched(); setBand(Math.min(pctOf(sub.band.top), 100 - v), v); }} />
            </Field>
          </>
        )}
        {fx('hide')}
      </Sec>

      <Sec id="look-voice" title="Voice" actions={tag('voice')} fold={sum.voice ?? ''}>
        <p class="hint card-intro">{`The ${T} voice that reads the translated lines aloud.`}</p>
        <Field group id="dubbing" label="Dubbing">
          <Choice
            name="dubbing"
            label="Dubbing"
            value={o.voice.off ? 'off' : 'voice'}
            onChange={(v) => onChange(withSubtitlesOnly(o, v === 'off'))}
            options={[{ value: 'voice', label: `${T} voice`, hint: 'The film is dubbed, its Chinese text hidden' }, { value: 'off', label: 'Subtitles only', hint: `The film's own sound, the ${T} line next to the Chinese one` }]}
          />
        </Field>
        {!o.voice.off && (<>
        <Field group id="voice-mode" label="Voices" jargon="Speakers">
          <Choice
            name="voice-mode"
            label="Voices"
            value={o.voice.mode}
            onChange={(v) => update((d) => { d.voice.mode = v; d.speakers.diarize = v === 'auto'; if (v === 'auto' && d.voice.role === MY_VOICE) d.voice.role = VOICE_CHOICES[targetOf(d)][0]!.value; })}
            options={[{ value: 'single', label: 'One voice', hint: 'The same voice for every line', art: glyph('A') }, { value: 'auto', label: 'A voice per speaker', hint: 'Men and women sound different', art: <span class="glyphs">{glyph('A')}{glyph('B')}</span> }]}
          />
        </Field>
        <Field id="voice-role" label={auto ? 'Voice when unsure' : 'Voice'} jargon="TTS Role" error={voiceError} hint={auto ? 'Used only when a speaker is unclear.' : mine ? 'Cloned from app/voice/km.wav and km.txt. Slower than Edge: it runs on this Mac.' : undefined}>
          <Select id="voice-role" value={o.voice.role} onChange={(v) => update((d) => { d.voice.role = v as VoiceRole; if (v === MY_VOICE) { d.voice.mode = 'single'; d.speakers.diarize = false; } })} options={auto ? VOICE_CHOICES[targetOf(o)].filter((c) => c.value !== MY_VOICE) : VOICE_CHOICES[targetOf(o)]} />
        </Field>
        {mine && !auto && <YourVoice />}
        <Field id="voice-rate" label="Speed" jargon="Voice Rate">
          {/* Unit 102: auto = the runner picks +0% to +20% from how packed the Khmer lines are, just before dubbing. */}
          <Switch id="voice-rate-auto" checked={o.voice.rate === 'auto'} label="Auto: pick the speed from how packed the lines are" hint="+0% to +20%, chosen after translation. The log says which." onChange={(v) => update((d) => void (d.voice.rate = v ? 'auto' : '+10%'))} />
          <Slider id="voice-rate" min={-50} max={50} step={5} value={o.voice.rate === 'auto' ? 10 : parseInt(o.voice.rate, 10)} disabled={o.voice.rate === 'auto'} format={(v) => signed(v, '%')} onChange={(v) => update((d) => void (d.voice.rate = signed(v, '%')))} />
        </Field>
        <Field id="voice-volume" label="Loudness" jargon="Voice Volume" hint="Raise it to make the voice stand out over the music.">
          <Slider id="voice-volume" min={-50} max={50} step={5} value={parseInt(o.voice.volume, 10)} format={(v) => signed(v, '%')} onChange={(v) => update((d) => void (d.voice.volume = signed(v, '%')))} />
        </Field>
        <Disclosure id="voice" summary={`Pitch ${o.voice.pitch}${auto ? ` · ${o.speakers.count === 0 ? 'speakers: automatic' : `${o.speakers.count} speakers`}` : ''}`}>
          <Field id="voice-pitch" label="Pitch" jargon="Pitch" hint={auto ? 'Base pitch; extra speakers of the same gender are shifted from it.' : undefined}>
            <Slider id="voice-pitch" min={-50} max={50} step={5} value={parseInt(o.voice.pitch, 10)} format={(v) => signed(v, 'Hz')} onChange={(v) => update((d) => void (d.voice.pitch = signed(v, 'Hz')))} />
          </Field>
          {auto && <NumField id="speakers" label="Number of speakers" hint="0 = automatic" min={0} max={10} step={1} value={o.speakers.count} onChange={(n) => update((d) => void (d.speakers.count = Math.min(10, Math.max(0, Math.round(n)))))} />}
          <p class="hint">{mine ? 'Voice service: OmniVoice (your cloned voice). Pitch is not used.' : 'Voice service: Edge TTS'}</p>
        </Disclosure>
        </>)}
        {fx('voice')}
      </Sec>

      {!o.voice.off && <Sec id="look-sound" title="Sound" actions={tag('sound')} fold={sum.sound ?? ''}>
        <p class="hint card-intro">{`How the ${T} voice, the film's music and the volume fit together.`}</p>
        <Switch id="separate" checked={o.audio.separateVocals} label={<>Keep the background music <span class="jargon">· vocal separation</span></>} onChange={(v) => update((d) => void (d.audio.separateVocals = v))} />
        <Switch id="hqsep" checked={!!o.audio.hqSeparation} disabled={!o.audio.separateVocals} label={<>Cleaner separation <span class="jargon">· UVR HQ_4</span></>} hint="Less Chinese voice left under the music, but about 10 extra minutes per 27-minute part. Off = Spleeter, fast." onChange={(v) => update((d) => void (v ? (d.audio.hqSeparation = true) : delete d.audio.hqSeparation))} />
        <Field id="bgvol" label="Music level" jargon="Background Volume" hint={o.audio.separateVocals && !o.audio.slowVideo ? `Level in the silences (dips under the voices). 0.8 is the usual level.` : `How loud the music sits under the ${T} voice. 0.8 is the usual level.`}>
          <Slider id="bgvol" min={0.1} max={4} step={0.1} value={o.audio.backgroundVolume} disabled={!o.audio.separateVocals} format={(v) => `${v.toFixed(1)}×`} onChange={(v) => update((d) => void (d.audio.backgroundVolume = Math.round(v * 10) / 10))} />
        </Field>
        <Field id="music" label="Your music" hint={musicLoading ? 'Loading your music… new tracks are measured once, about 1 second each.' : tracks.files.length === 0 ? 'Put royalty-free mp3 files in app/music/ to list them here.' : `An extra track under the film's music. It dips whenever the ${T} voice speaks.`}>
          <div class="music-pick">
            <Select
              id="music"
              value={aiMusic ? AI_MUSIC : own?.file ?? ''}
              onChange={(v) => update((d) => void (v === AI_MUSIC ? (d.audio.music = { auto: true, volume: lastMusicVolume }) : v ? (d.audio.music = { file: v, volume: lastMusicVolume }) : delete d.audio.music))}
              options={[{ value: '', label: 'None' }, { value: AI_MUSIC, label: 'AI picks per scene (safe-to-post tracks)' }, ...(own && !tracks.files.includes(own.file) ? [{ value: own.file, label: `${own.file} (missing)` }] : [])]}
              groups={[
                { label: 'No copyright · safe to post', options: groups.free.map((t) => ({ value: t, label: trackLabel(t, tracks) })) },
                { label: 'Copyrighted · can get the post muted or blocked', options: groups.copyrighted.map((t) => ({ value: t, label: trackLabel(t, tracks) })) },
              ].filter((g) => g.options.length > 0)}
            />
            <Button kind="secondary" icon={playing ? 'stop' : 'play'} disabled={!own || !tracks.files.includes(own.file)} ariaLabel={playing ? 'Stop the preview' : 'Listen to the music'} onClick={togglePreview}>{playing ? 'Stop' : 'Listen'}</Button>
          </div>
          {own && tracks.files.includes(own.file) && !isFreeTrack(own.file, tracks) && <p class="hint is-error">Copyrighted: TikTok, YouTube or Facebook can mute this part or block it in some countries.</p>}
          {aiMusic && <AiMusicHint tracks={tracks} />}
          {aiMusic && <Switch id="music-fetch" checked={!!aiMusic.fetch} label="Download free music when a mood is missing" hint="Kevin MacLeod tracks from incompetech.com (CC BY 4.0). Downloaded tracks go into app/music/ and count as safe to post." onChange={(v) => update((d) => { const m = d.audio.music; if (m && 'auto' in m) { if (v) m.fetch = true; else delete m.fetch; } })} />}
          {own && <audio ref={player} src={`/api/music/file?name=${encodeURIComponent(own.file)}`} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setPlaying(false)} />}
        </Field>
        {!musicLoading && <TrackMoods tracks={tracks} onChange={setTracks} />}
        <Field id="music-volume" label="Your music level" hint={musicVol > 0.35 ? `Too loud for background music: it can drown the ${T} voice. Try 10-25%.` : 'Quiet under the voice. 10-25% is the usual range. The preview plays at this level.'}>
          <Slider id="music-volume" min={0.05} max={1} step={0.05} value={musicVol} disabled={!music} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => { const vol = Math.round(v * 20) / 20; setLastMusicVolume(vol); update((d) => void (d.audio.music && (d.audio.music.volume = vol))); }} />
        </Field>
        <Switch id="loudness" checked={!!o.audio.loudness} label={<>Even out the loudness <span class="jargon">· -14 LUFS</span></>} hint={explain('Every part plays at the same volume, the level TikTok, YouTube and Facebook aim for, so viewers never reach for the volume between parts. Voice and music keep their balance.', 'some parts sound quieter or louder than others.')} onChange={(v) => update((d) => void (v ? (d.audio.loudness = true) : delete d.audio.loudness))} />
        <Disclosure id="sound" summary={[o.audio.timing ? 'steady voice' : '', o.audio.ttsSpeedup ? 'voice sped up' : '', o.audio.slowVideo ? 'video slowed' : '', o.audio.cutPauses ? 'pauses cut' : '', o.audio.speedPauses ? 'pauses sped up' : ''].filter(Boolean).join(' · ') || 'neither on'}>
          {/* Unit 99: steady voice places each line on its own time, so it and slowing the video exclude each other. */}
          <Switch id="steady" checked={o.audio.timing === 'overlap'} label="Steady voice: lines start on time, voices may overlap" hint={`A line starts when its character speaks and may talk over the line before for up to 0.3 seconds, so a long line never makes the next ones late. Sets a +0% voice speed to Auto and turns on the voice speed-up so lines fit. Turns off slowing the video.`} onChange={(v) => update((d) => { if (v) { d.audio.timing = 'overlap'; d.audio.ttsSpeedup = true; d.audio.slowVideo = false; if (d.voice.rate === '+0%') d.voice.rate = 'auto'; } else delete d.audio.timing; })} />
          <Switch id="speedup" checked={o.audio.ttsSpeedup} label={<>Speed up the voice to fit <span class="jargon">· TTS Speedup</span></>} onChange={(v) => update((d) => { d.audio.ttsSpeedup = v; })} />
          <Switch id="slowvideo" checked={o.audio.slowVideo} label={<>Slow the video to fit the voice <span class="jargon">· Slow Video</span></>} hint="Parts can come out a little longer." onChange={(v) => update((d) => { d.audio.slowVideo = v; if (v) delete d.audio.timing; })} />
          {/* Unit 104: Keep / Cut (unit 99) / Speed up. Both go through the burn, so the same rules grey them out. */}
          <Field group id="pauses" label="Pauses in the voice" hint={!sub.burn ? `Needs burned ${T} subtitles: the pauses are changed while they are burned.` : o.episodes.cliffhanger ? 'Not with the cliffhanger ending yet: turn that off first.' : o.audio.cutPauses ? `Every pause of 0.8 s or more in the ${T} voice is cut from the part (0.25 s kept each side). Undo any cut in the part editor. Your music is added after the cuts, so it never skips.` : o.audio.speedPauses ? `Every pause of 0.8 s or more in the ${T} voice plays faster (up to 4×, longer pauses faster) so it passes in about 1.5 s, but what happens on screen is still seen. The voice is never sped up. Change any one in the part editor. Your music is added after, at normal speed.` : 'Pauses stay as they are.'}>
            <Segmented name="pauses" label="Pauses in the voice" value={o.audio.cutPauses ? 'cut' : o.audio.speedPauses ? 'speed' : 'keep'} disabled={!sub.burn || !!o.episodes.cliffhanger} onChange={(v) => update((d) => { delete d.audio.cutPauses; delete d.audio.speedPauses; if (v === 'cut') d.audio.cutPauses = true; if (v === 'speed') d.audio.speedPauses = true; })} options={[{ value: 'keep', label: 'Keep' }, { value: 'cut', label: 'Cut' }, { value: 'speed', label: 'Speed up' }]} />
          </Field>
        </Disclosure>
        {fx('sound')}
      </Sec>}

      <Sec id="look-length" title="Part length" actions={tag('length')} fold={sum.length ?? ''} forceOpen={!!lenError}>
        <p class="hint card-intro">Long movies are cut into parts for posting. Pick how long each part should be.</p>
        <fieldset class="plain" disabled={lengthDisabled}>
          <legend class="sr">Part length</legend>
          <Choice
            name="length"
            label="Part length"
            value={o.episodes.onePart ? 'one' : o.episodes.twoParts ? 'two' : customOpen ? 'custom' : preset}
            disabled={lengthDisabled}
            onChange={(v) => {
              setCustomOpen(v === 'custom');
              if (v === 'one') return update((d) => void (delete d.episodes.twoParts, (d.episodes.onePart = true)));
              if (v === 'two') return update((d) => void (delete d.episodes.onePart, (d.episodes.twoParts = true)));
              if (v === 'custom') return update((d) => void (delete d.episodes.onePart, delete d.episodes.twoParts));
              update((d) => void (d.episodes = { ...presets[v], ...(d.episodes.cliffhanger && { cliffhanger: true as const }) }));
            }}
            options={[
              ...(Object.keys(LENGTH_LABELS) as (keyof EpisodePresets)[]).map((k) => {
                const { name, range } = splitLength(LENGTH_LABELS[k]);
                return { value: k, label: name, hint: range };
              }),
              { value: 'custom' as const, label: 'Custom', hint: 'Pick From and To' },
              { value: 'two' as const, label: 'Cut into 2 parts', hint: 'One cut near the middle' },
              { value: 'one' as const, label: 'Keep in one part', hint: 'Not cut' },
            ]}
          />
        </fieldset>
        {customOpen && !lengthDisabled && (
          <div class="pair">
            <NumField id="len-from" label="From (min)" min={0.5} step={0.5} value={o.episodes.minMin} onChange={(n) => update((d) => void (d.episodes = { ...d.episodes, minMin: n, minRestMin: n / 2 }))} />
            <NumField id="len-to" label="To (min)" min={1} step={0.5} value={o.episodes.maxMin} onChange={(n) => update((d) => void (d.episodes.maxMin = n))} />
          </div>
        )}
        {lenError && !lengthDisabled && <p class="field-error" role="alert">{lenError}</p>}
        {lengthLock === undefined && (
          <Switch id="cliffhanger" checked={!!o.episodes.cliffhanger} label="End every part on a cliffhanger" disabled={!!o.episodes.onePart} hint={o.episodes.onePart ? 'One part is also the last part, so it keeps its real ending.' : "DeepSeek picks the most suspenseful line in the last 2 minutes of each part and the video stops there, so viewers want the next one. The last part keeps its real ending. Needs a DeepSeek key. The full video is kept aside."} onChange={(v) => update((d) => { if (v) { d.episodes.cliffhanger = true; delete d.audio.cutPauses; delete d.audio.speedPauses; } else delete d.episodes.cliffhanger; })} />
        )}
        {lengthLock === 'cut' && <p class="hint">The parts are already cut. To change the length, use Render again on the movie page.</p>}
        {lengthLock === 'single-only' && <p class="hint">Keep as one makes one part, so the length does not apply.</p>}
        {!lengthDisabled && fx('length')}
      </Sec>

      <Sec id="look-speech" title="Speech & translation" actions={tag('speech')} fold={[sum.speech, sum.translation].filter(Boolean).join(' · ')} forceOpen={!!langError}>
        <p class="hint card-intro">{`How the speech in the movie is written down and translated into ${T}. The defaults work for most Chinese films.`}</p>
        <KeyStatus options={o} />
        <Disclosure id="speech" label="Speech and translation" forceOpen={!!langError} summary={summaryOf(o)}>
          <Field id="lang" label="Spoken language" jargon="Source Language" error={langError}>
            <Select id="lang" value={o.recognition.sourceLanguage} onChange={(v) => update((d) => void (d.recognition = withSourceLanguage(d, v as Language).recognition))} options={LANGUAGES.map((l) => ({ value: l.value, label: l.label }))} />
          </Field>
          <Field id="translator" label="Translator" jargon="Translation Channel">
            <Select
              id="translator"
              value={o.translation.engine}
              onChange={(v) => update((d) => void (d.translation.engine = v as Translator))}
              groups={[
                { label: 'Free', options: TRANSLATORS.filter((t) => t.group === 'free') },
                { label: 'AI, needs a key', options: TRANSLATORS.filter((t) => t.group === 'ai') },
                { label: 'AI on this Mac', options: TRANSLATORS.filter((t) => t.group === 'local') },
              ].map((g) => ({ label: g.label, options: g.options.map((t) => ({ value: t.value, label: t.label })) }))}
            />
          </Field>
          <p class="hint">Into: {T} <span class="jargon">· Target</span></p>
          <p class="hint">English movie: faster-whisper with Spoken language English, not Auto-detect. Chinese movie: FunASR.</p>
          {chineseOnWhisper(o) && (
            <Callout tone="warn" actions={<Button icon="redo" onClick={() => update((d) => void (d.recognition = withSourceLanguage(d, d.recognition.sourceLanguage).recognition))}>Switch to FunASR</Button>}>
              FunASR is the default for Chinese: in our test it fixed most of Whisper's mishearings and adds punctuation. Whisper is meant for English.
            </Callout>
          )}
          <Disclosure id="speech-more" summary={`${shortLabel(engineLabel(o.recognition.engine))}${o.recognition.llmCorrection ? ' · AI line fix on' : ''}`}>
            <Field id="engine" label="Speech engine" jargon="STT Service">
              <Select
                id="engine"
                value={o.recognition.engine}
                onChange={(v) => update((d) => { d.recognition.engine = v as Engine; d.recognition.model = ENGINE_MODELS[v as Engine][0] ?? ''; })}
                groups={[
                  { label: 'On this Mac, free', options: ENGINES.filter((e) => e.group === 'local').map((e) => ({ value: e.value, label: e.label })) },
                  { label: 'Online, needs a key', options: ENGINES.filter((e) => e.group === 'online').map((e) => ({ value: e.value, label: e.label })) },
                ]}
              />
            </Field>
            <Field id="model" label="Model" jargon="Model">
              <Select id="model" value={o.recognition.model} disabled={modelList.length < 2} onChange={(v) => update((d) => void (d.recognition.model = v))} options={modelList.map((m) => ({ value: m.name, label: `${m.name || 'built-in'}${m.downloaded ? ' (downloaded)' : ''}` }))} />
            </Field>
            {benchLine(o.recognition.engine, o.recognition.model, o.recognition.sourceLanguage) && <p class="hint">{benchLine(o.recognition.engine, o.recognition.model, o.recognition.sourceLanguage)}</p>}
            {pick?.downloaded === false && <Callout tone="warn">Downloads on first run (it can take a while). Don't start a second movie while it downloads.</Callout>}
            <Switch
              id="llmfix"
              checked={o.recognition.llmCorrection}
              label={<>Let an AI fix the recognised lines <span class="jargon">· LLM Correction</span></>}
              hint={o.recognition.llmCorrection ? 'An AI re-splits and fixes the recognised lines (DeepSeek, small cost). Can help when two speakers end up in one line.' : undefined}
              onChange={(v) => update((d) => void (d.recognition.llmCorrection = v))}
            />
            <Switch
              id="splitcuts"
              checked={!!o.recognition.splitAtCuts}
              label="Start a new line at every scene change"
              hint={explain(`When the picture cuts to a new scene, a new line starts there. A short line right after a cut is no longer glued onto the line before it, so its ${T} voice plays in the right scene.`, `the ${T} voice seems to start before the scene it belongs to.`)}
              onChange={(v) => update((d) => void (v ? (d.recognition.splitAtCuts = true) : delete d.recognition.splitAtCuts))}
            />
            <Switch
              id="fixscreen"
              checked={!!o.recognition.fixFromScreen}
              label="Fix misheard lines from on-screen subtitles"
              hint={explain(`When the video already shows subtitles, a heard line that is almost the same as the text on screen takes the on-screen words (heard 'heart', screen says 'hard'). Adds about half a minute per part.`, `a word in the source line sounds right but makes no sense.`)}
              onChange={(v) => update((d) => void (v ? (d.recognition.fixFromScreen = true) : delete d.recognition.fixFromScreen))}
            />
          </Disclosure>
        </Disclosure>
        {fx('speech')}
      </Sec>
    </div>
    </BoxCtx.Provider>
  );
}
