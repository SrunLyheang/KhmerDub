import { useEffect, useRef, useState } from 'preact/hooks';
import type * as api from '../../api/client.js';
import { isFreeTrack, musicGroups, trackLabel } from '../../logic/musicGroups.js';
import { Button } from '../../ui/Button.js';
import type { SelectOption } from '../../ui/Select.js';
import { Select } from '../../ui/Select.js';

// A track from app/music/ in two groups (no copyright / copyrighted), with Listen and the copyright warning.
// `specials` come first (As made, No music, AI music per scene); `file` is the track to listen to (null: none).
export function TrackPicker({ id, value, specials, tracks, file, volume, disabled, onChange }: {
  id: string;
  value: string;
  specials: SelectOption[];
  tracks: api.MusicList | null;
  file: string | null;
  volume: number;
  disabled?: boolean;
  onChange: (v: string) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    if (player.current) player.current.volume = Math.min(1, volume);
  }, [volume, file]); // File: a new track is a new <audio> (key), which starts at full volume
  const groups = tracks ? musicGroups(tracks) : { free: [], copyrighted: [] };
  return (
    <>
      <div class="music-pick">
        <Select
          id={id}
          value={value}
          disabled={disabled}
          onChange={onChange}
          options={specials}
          groups={tracks ? [
            { label: 'No copyright · safe to post', options: groups.free.map((t) => ({ value: t, label: trackLabel(t, tracks) })) },
            { label: 'Copyrighted · can get the post muted or blocked', options: groups.copyrighted.map((t) => ({ value: t, label: trackLabel(t, tracks) })) },
          ].filter((g) => g.options.length > 0) : []}
        />
        <Button icon={playing ? 'stop' : 'play'} disabled={!file} ariaLabel={playing ? 'Stop the preview' : 'Listen to the music'} onClick={() => (playing ? player.current?.pause() : void player.current?.play())}>{playing ? 'Stop' : 'Listen'}</Button>
      </div>
      {file && tracks && !isFreeTrack(file, tracks) && <p class="hint is-error">Copyrighted: TikTok, YouTube or Facebook can mute this part or block it in some countries.</p>}
      {file && <audio key={file} ref={player} src={`/api/music/file?name=${encodeURIComponent(file)}`} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onError={() => setPlaying(false)} />}
    </>
  );
}
