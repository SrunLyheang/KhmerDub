import { useEffect, useRef } from 'preact/hooks';
import { Button } from '../../ui/Button.js';
import { Select } from '../../ui/Select.js';
import { SPEEDS } from '../../state/prefs.js';
import { closePlayer, playerSrc, playerStore, registerVideo, setPlayerSpeed } from '../../state/player.js';
import { useStore } from '../../state/store.js';

export function Player() {
  const cur = useStore(playerStore, (s) => s.current);
  const speed = useStore(playerStore, (s) => s.speed);
  const error = useStore(playerStore, (s) => s.error);
  const box = useRef<HTMLDivElement>(null);
  const vid = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    registerVideo(vid.current);
    return () => registerVideo(null);
  }, []);

  const key = cur ? `${cur.videoId}/${cur.ep}/${cur.bust ?? ''}` : '';
  useEffect(() => {
    const v = vid.current;
    if (!v || !cur) return;
    const startAt = cur.startAt;
    v.src = playerSrc(cur);
    v.defaultPlaybackRate = v.playbackRate = Number(playerStore.get().speed);
    const ready = () => {
      if (startAt !== undefined) v.currentTime = startAt;
    };
    v.addEventListener('loadedmetadata', ready, { once: true });
    void v.play().catch(() => {});
    return () => v.removeEventListener('loadedmetadata', ready);
    // Only a different part or a reload restarts playback eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Main gets bottom padding of the player's height, so it never hides the last row.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--player-h', cur ? `${el.offsetHeight + 16}px` : '0px');
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cur]);

  return (
    <div class={`player size-${cur?.size ?? 'mini'}`} ref={box} hidden={!cur} role="region" aria-label="Player">
      <div class="player-head">
        <span class="player-name">{cur ? `${cur.title} · ${cur.partTitle}` : ''}</span>
        <div class="player-tools">
          <label class="player-speed">
            <span class="sr">Playback speed</span>
            <Select id="player-speed" value={speed} ariaLabel="Playback speed" options={SPEEDS.map((s) => ({ value: s, label: `${Number(s)}×` }))} onChange={setPlayerSpeed} />
          </label>
          <Button
            icon={cur?.size === 'large' ? 'minimize' : 'maximize'}
            ariaLabel={cur?.size === 'large' ? 'Smaller player' : 'Larger player'}
            onClick={() => cur && playerStore.set({ current: { ...cur, size: cur.size === 'large' ? 'mini' : 'large' } })}
          />
          <Button icon="x" ariaLabel="Close player" onClick={closePlayer} />
        </div>
      </div>
      <video ref={vid} controls playsInline preload="metadata" onError={() => cur && playerStore.set({ error: "Can't play this part: the file is missing or still being made." })} onLoadedMetadata={() => playerStore.set({ error: '' })} />
      {error && (
        <p class="errorbox" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
