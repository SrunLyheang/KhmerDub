import { useEffect, useRef, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { MusicList } from '../../api/client.js';
import type { Mood } from '../../api/types.js';
import { isFreeTrack, moodCounts, moodSummary, MOODS, musicGroups, trackName } from '../../logic/musicGroups.js';
import { useAction, type Action } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Disclosure } from '../../ui/Disclosure.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Select } from '../../ui/Select.js';

export function TrackMoods({ tracks, onChange }: { tracks: MusicList; onChange: (t: MusicList) => void }) {
  const save = useAction(async (file: string, moods: Mood[]) => {
    onChange({ ...tracks, moods: await api.putMoods(file, moods) });
    return `Moods saved for ${trackName(file)}.`;
  });
  const [failed, setFailed] = useState<string[]>([]);
  const player = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => player.current?.pause(), []);
  const listen = (f: string) => {
    const a = player.current;
    if (!a) return;
    if (playing === f) return a.pause();
    a.src = `/api/music/file?name=${encodeURIComponent(f)}`;
    setPlaying(f);
    void a.play().catch(() => setPlaying(null));
  };
  const find = useAction(async () => {
    const r = await api.fetchFreeMusic();
    const { added, failed, asked: _asked, ...list } = r;
    onChange(list);
    setFailed(failed);
    return added.length ? `${added.length} free track${added.length === 1 ? '' : 's'} downloaded and measured.` : 'No new track was downloaded.';
  });
  if (tracks.files.length === 0 && !find.busy) return <FindButton find={find} failed={failed} />;
  const counts = moodCounts(tracks);
  const { free, copyrighted } = musicGroups(tracks);
  const none = MOODS.filter((k) => counts[k] === 0);
  const moodOptions = MOODS.map((k) => ({ value: k, label: k }));
  return (
    <Disclosure id="track-moods" label="Track moods" summary={`Safe to post: ${moodSummary(counts)}`}>
      <p class="hint">
        The app listens to the first 90 seconds of each track and tags its mood. Change a tag if it sounds wrong: yours are kept.
        {none.length > 0 && ` No safe-to-post track for: ${none.join(', ')}.`}
      </p>
      <ul class="trackmoods">
        {[...free, ...copyrighted].map((f) => {
          const t = tracks.moods?.[f];
          const [first, second] = t?.moods ?? [];
          const set = (a: string, b: string) => void save.run(f, [a, ...(b && b !== a ? [b] : [])] as Mood[]);
          return (
            <li key={f}>
              <Button kind="secondary" icon={playing === f ? 'stop' : 'play'} ariaLabel={`${playing === f ? 'Stop' : 'Listen to'} ${trackName(f)}`} onClick={() => listen(f)}>{playing === f ? 'Stop' : 'Listen'}</Button>
              <span class="trackmoods-name">
                {trackName(f)}
                {!isFreeTrack(f, tracks) && <span class="hint"> · copyrighted (the AI never picks it)</span>}
                {tracks.downloaded?.[f] && <> · <a class="hint" href={tracks.downloaded[f]!.sourceUrl} target="_blank" rel="noreferrer" title={`${tracks.downloaded[f]!.license === 'cc0' ? 'CC0' : `CC BY ${tracks.downloaded[f]!.licenseVersion}`.trim()} · ${tracks.downloaded[f]!.creator}`}>source</a></>}
                {t?.by === 'owner' && <span class="hint"> · set by you</span>}
                {t?.error && <span class="hint is-error"> · could not be measured</span>}
                {!t && <span class="hint"> · not measured yet</span>}
              </span>
              <Select id={`mood1-${f}`} ariaLabel={`Mood of ${trackName(f)}`} value={first ?? ''} disabled={save.busy} onChange={(v) => v && set(v, second ?? '')} options={[...(first ? [] : [{ value: '', label: 'Pick a mood' }]), ...moodOptions]} />
              <Select id={`mood2-${f}`} ariaLabel={`Second mood of ${trackName(f)}`} value={second ?? ''} disabled={save.busy || !first} onChange={(v) => first && set(first, v)} options={[{ value: '', label: 'No second mood' }, ...moodOptions.filter((o) => o.value !== first)]} />
            </li>
          );
        })}
      </ul>
      <audio ref={player} preload="none" onPause={() => setPlaying(null)} onEnded={() => setPlaying(null)} onError={() => setPlaying(null)} />
      <ErrorBox message={save.error} />
      <FindButton find={find} failed={failed} />
    </Disclosure>
  );
}

function FindButton({ find, failed }: { find: Action<[]>; failed: string[] }) {
  return (
    <div class="trackmoods-find">
      <Button kind="secondary" icon="download" busy={find.busy} busyLabel="Finding music…" onClick={() => void find.run()}>Find free music now</Button>
      <p class="hint">Downloads Kevin MacLeod tracks (incompetech.com, CC BY 4.0) for every mood with fewer than 2 safe-to-post tracks.</p>
      {failed.length > 0 && <ul class="hint">{failed.map((f) => <li key={f}>{f}</li>)}</ul>}
      <ErrorBox message={find.error} />
    </div>
  );
}
