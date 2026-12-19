import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Options, PartSound } from '../../api/types.js';
import { bgLabel, effective, fromLine, loopHint, trimSound } from '../../logic/partSound.js';
import { Button } from '../../ui/Button.js';
import { Field } from '../../ui/Field.js';
import { Slider } from '../../ui/Slider.js';
import { Switch } from '../../ui/Switch.js';
import { TrackPicker } from './TrackPicker.js';

const AUTO = '\u0000auto';
const NONE = '\u0000none';

export function CheckSound({ movie, draft, partTitle, partSec, voiceOff, zhKept, hearZh, trackSec, onHearZh, onChange }: {
  movie: Options['audio'];
  draft: PartSound | null;
  partTitle: string;
  partSec: number;
  voiceOff: boolean;
  zhKept: boolean;
  hearZh: boolean;
  trackSec: number;
  onHearZh: (v: boolean) => void;
  onChange: (d: PartSound | null) => void;
}) {
  const [tracks, setTracks] = useState<api.MusicList | null>(null);
  useEffect(() => {
    api.getMusic().then(setTracks, () => setTracks({ files: [], free: [], popular: [] }));
  }, []);
  const eff = effective(movie, draft);
  const changed = !!trimSound(movie, draft);
  const file = eff.music && 'file' in eff.music ? eff.music.file : null;
  const auto = !!eff.music && 'auto' in eff.music;
  const volume = eff.music?.volume ?? (movie.music?.volume ?? 0.15);
  const set = (patch: PartSound) => onChange({ ...draft, ...patch });
  const tag = (mine: boolean) => (mine ? 'this part' : 'movie setting');

  return (
    <div class="ck-sound">
      <div class={`ck-fromset${changed ? ' is-changed' : ''}`} role="status">
        <span>{fromLine(movie, draft, partTitle)}</span>
        {changed && <Button kind="ghost" onClick={() => onChange(null)}>Back to movie settings</Button>}
      </div>

      <h3 class="ck-sec">From the original video</h3>
      <Field id="ck-bg" label="Background sound (Chinese voice removed)" hint={movie.separateVocals && !movie.slowVideo ? `Footsteps, rain, the film's own music: level in the silences (dips under the voices). ${bgLabel(movie.backgroundVolume)} is the movie setting.` : movie.separateVocals ? `Footsteps, rain, the film's own music. Turn it down if it fights the Khmer voice. ${bgLabel(movie.backgroundVolume)} is the movie setting.` : 'Background is not separated for this movie (Look & sound → Separate the voice).'}>
        <Slider id="ck-bg" min={0.1} max={4} step={0.1} value={eff.background} disabled={!movie.separateVocals} format={(v) => `${bgLabel(v)} · ${tag(eff.background !== movie.backgroundVolume)}`} onChange={(v) => set({ backgroundVolume: Math.round(v * 10) / 10 })} />
      </Field>
      <Switch id="ck-zh" checked={hearZh && zhKept} disabled={!zhKept} stateWord={false} onChange={onHearZh} label="Hear the Chinese voice while checking (never in the final video)" hint={zhKept ? undefined : movie.separateVocals ? 'The separated voice was not kept for this part.' : 'Background is not separated for this movie (Look & sound → Separate the voice).'} />

      <h3 class="ck-sec">Added music · this part only</h3>
      <Field id="ck-music" label="Track" hint={voiceOff ? "Subtitles only keeps the film's own sound: no added music." : auto ? 'The AI picks a free track for each scene after Approve, so the preview has no music.' : undefined}>
        <TrackPicker
          id="ck-music"
          value={auto ? AUTO : file ?? NONE}
          specials={[{ value: AUTO, label: 'AI music per scene' }, { value: NONE, label: 'No music' }]}
          tracks={tracks}
          file={file}
          volume={volume}
          disabled={voiceOff}
          onChange={(v) => set({ music: v === AUTO ? { auto: true, volume } : { file: v === NONE ? null : v, volume } })}
        />
      </Field>
      <Switch
        id="ck-loop"
        checked={eff.loop || !file}
        disabled={!file}
        stateWord={false}
        onChange={(on) => onChange(on ? (({ loop: _drop, ...rest }) => rest)(draft ?? {}) : { ...draft, loop: false })}
        label="Loop the music to the end of the part"
        hint={auto ? 'AI music is made to fit each scene, so it never runs out.' : file ? loopHint(trackSec, partSec, eff.loop) : undefined}
      />
      <Field id="ck-mvol" label="Music level" hint={volume > 0.35 ? 'Too loud for background music: it can drown the voice. Try 10–25%.' : '10–25% is the usual range. The music dips by itself while the Khmer voice speaks.'}>
        <Slider id="ck-mvol" min={0.05} max={1} step={0.05} value={volume} disabled={!eff.music || voiceOff} format={(v) => `${Math.round(v * 100)}% · ${tag(!!draft?.music && !!trimSound(movie, { music: draft.music }))}`} onChange={(v) => eff.music && set({ music: { ...eff.music, volume: Math.round(v * 20) / 20 } })} />
      </Field>
    </div>
  );
}
