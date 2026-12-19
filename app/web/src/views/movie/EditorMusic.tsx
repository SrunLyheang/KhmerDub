import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { EditMusic, Options } from '../../api/types.js';
import { trackName } from '../../logic/musicGroups.js';
import { Field } from '../../ui/Field.js';
import { Slider } from '../../ui/Slider.js';
import { TrackPicker } from './TrackPicker.js';

const MADE = '\u0000made';
const NONE = '\u0000none';

export function musicLabel(m: EditMusic | null, made: Options['audio']['music']): string {
  if (m) return m.file ? trackName(m.file) : 'No music';
  if (!made) return 'No music (as made)';
  return 'auto' in made ? 'AI music per scene (as made)' : `${trackName(made.file)} (as made)`;
}

export function EditorMusic({ music, made, noVoice, onChange }: { music: EditMusic | null; made: Options['audio']['music']; noVoice: boolean; onChange: (m: EditMusic | null) => void }) {
  const [tracks, setTracks] = useState<api.MusicList | null>(null);
  useEffect(() => {
    api.getMusic().then(setTracks, () => setTracks({ files: [], free: [], popular: [] }));
  }, []);
  const volume = music?.volume ?? made?.volume ?? 0.15;
  const file = music?.file ?? null;
  return (
    <div class="ce-inspector">
      <h2>Music</h2>
      <Field id="ce-music" label="Track" hint={tracks && tracks.files.length === 0 ? 'Put royalty-free mp3 files in app/music/ to list them here.' : noVoice ? 'This part has no music-free voice track, so the preview plays it as made: render it again to hear music live.' : 'Plays in the preview as you pick it, and dips whenever the Khmer voice speaks. Export makes only the sound again when nothing else changed.'}>
        <TrackPicker
          id="ce-music"
          value={music ? file ?? NONE : MADE}
          specials={[{ value: MADE, label: 'As made' }, { value: NONE, label: 'No music' }]}
          tracks={tracks}
          file={file}
          volume={volume}
          onChange={(v) => onChange(v === MADE ? null : { file: v === NONE ? null : v, volume, ...(music?.voice !== undefined && { voice: music.voice }) })}
        />
      </Field>
      <Field id="ce-music-volume" label="Music level" hint={volume > 0.35 ? 'Too loud for background music: it can drown the voice. Try 10-25%.' : '10-25% is the usual range.'}>
        <Slider id="ce-music-volume" min={0.05} max={1} step={0.05} value={volume} disabled={!file} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => music && onChange({ ...music, volume: Math.round(v * 20) / 20 })} />
      </Field>
      <Field id="ce-voice-volume" label="Voice level" hint={music ? 'The Khmer voice, louder or quieter. 100% is as recorded.' : 'Pick a track or No music to set the voice level.'}>
        <Slider id="ce-voice-volume" min={0.5} max={2} step={0.05} value={music?.voice ?? 1} disabled={!music} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => music && onChange({ ...music, voice: Math.round(v * 20) / 20 })} />
      </Field>
      <p class="hint">As made: {musicLabel(null, made).replace(' (as made)', '')}. No music keeps only the Khmer voice. Delete on the Music track turns the music off.</p>
    </div>
  );
}
