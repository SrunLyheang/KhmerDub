import { useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { Disk, HistoryJob, Platform, PlannedPost } from '../../api/types.js';
import { clock, plural, shortDate, size } from '../../logic/format.js';
import { inShow, marksText, platformCount, platformItems, platformWord, type MovieMarks } from '../../logic/library.js';
import { PLATFORM_NAMES } from '../../logic/schedule.js';
import type { Tone } from '../../logic/status.js';
import { refreshLibrary } from '../../state/data.js';
import { playPart } from '../../state/player.js';
import { toast } from '../../state/toast.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { Confirm } from '../../ui/Confirm.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Menu, type MenuItem } from '../../ui/Menu.js';
import { PartStrip } from '../../ui/PartStrip.js';
import { Poster } from '../../ui/Poster.js';
import { StatusPill } from '../../ui/Pill.js';

const PLATFORMS: Platform[] = ['tiktok', 'facebook', 'youtube'];

export function MovieRow({ job, status, disk, marks, postedOn, plan, posts, km, checkPart1, runningThis, queued, picked, onPick }: {
  job: HistoryJob; status: [string, Tone]; disk: Disk | null; marks: MovieMarks; postedOn: Platform[]; plan?: { at: string } | undefined;
  posts: PlannedPost[]; km?: string | undefined; checkPart1: boolean; runningThis: boolean; queued: boolean; picked: boolean; onPick: (on: boolean) => void;
}) {
  const [ask, setAsk] = useState(false);
  const used = disk?.perMovie[job.videoId];
  const first = job.episodes.find((e) => e.id === marks.parts.find((p) => p.mark === 'ready')?.id) ?? job.episodes.find((e) => e.status === 'done');
  const toPost = marks.counts.ready + marks.counts.drafted;
  const failedPart = marks.parts.find((p) => p.mark === 'failed');
  const focusKey = `watch-${job.videoId}`;
  const reveal = useAction(async () => void (await api.reveal(job.videoId)));
  const del = useAction(async () => {
    await api.deleteMovie(job.videoId);
    setAsk(false);
    await refreshLibrary();
    toast("Moved to the Trash: drag it back from Finder's Trash.");
  });
  const files = job.episodes.filter((e) => e.status === 'done').reduce((n, e) => n + 2 + e.speeds.length, 0);
  const next = checkPart1 ? <Button kind="primary" size="sm" icon="eye" href={`#movie/${job.videoId}`}>Check Part 1</Button>
    : failedPart ? <Button size="sm" icon="alert" href={`#movie/${job.videoId}`}>Fix {failedPart.title}</Button>
    : toPost > 0 ? <Button size="sm" icon="calendar" href="#schedule" ariaLabel={`Post or schedule ${plural(toPost, 'part')} of ${job.title}`}>Post {plural(toPost, 'part')}</Button>
    : inShow('scheduled', marks, false) ? <Button size="sm" icon="clock" href={`#schedule/${job.videoId}`} ariaLabel={`See where ${job.title} is on the schedule`}>On schedule</Button>
    : <Button size="sm" href={`#movie/${job.videoId}`}>Open</Button>;
  const mark = useAction(async (ep: string, on: boolean, p: Platform) => {
    await api.setPosted(job.videoId, ep, on, p);
    await refreshLibrary();
  });
  const more: MenuItem[] = [
    { label: 'Open movie', icon: 'film', href: `#movie/${job.videoId}` },
    ...(job.libraryFolder ? [{ label: 'Show in Finder', icon: 'folder' as const, onSelect: () => void reveal.run() }] : []),
    ...PLATFORMS.flatMap((p) => platformItems(job, posts, p).flatMap((it): MenuItem[] => it.state === 'marked'
      ? [{ label: `${PLATFORM_NAMES[p]}: untick ${it.title} posted`, icon: 'x', onSelect: () => void mark.run(it.ep, false, p) }]
      : it.state !== 'sent' && it.state !== 'planned' && it.made
        ? [{ label: `${PLATFORM_NAMES[p]}: mark ${it.title} posted`, icon: 'check', onSelect: () => void mark.run(it.ep, true, p) }]
        : [])),
    { label: 'Delete movie', icon: 'trash', danger: true, onSelect: () => setAsk(true) },
  ];
  const plat = (p: Platform) => {
    const c = platformCount(job, posts, p);
    if (c.total === 0) return <span class="muted">–</span>;
    const w = platformWord(c);
    return (
      <span class="libplat" title={`${PLATFORM_NAMES[p]}: ${c.posted} of ${c.total} posted${c.planned ? ` (${c.planned} still scheduled)` : ''}`}>
        <span class="mono">{c.posted}/{c.total}</span>
        <span class={`libplat-w${w === 'failed' ? ' is-bad' : c.failed === 0 && c.posted === c.total ? ' is-ok' : ''}`}>{w}</span>
      </span>
    );
  };
  return (
    <>
      <tr>
        <td><input type="checkbox" checked={picked} aria-label={`Select ${job.title}`} onChange={(e) => onPick(e.currentTarget.checked)} /></td>
        <td>
          <div class="libmovie">
          <a class="libmovie-pic" href={`#movie/${job.videoId}`} tabIndex={-1} aria-hidden="true"><Poster videoId={job.videoId} title={job.title} size="row" /></a>
          <span class="libmovie-text">
            <a class="libmovie-title clamp" href={`#movie/${job.videoId}`} title={job.title}>{job.title}</a>
            {km && <span class="km libmovie-km clamp" lang="km">{km}</span>}
            <span class={`libmovie-sum${marks.counts.failed ? ' is-bad' : ''}`}>
              {marksText(marks.counts) || 'Nothing finished yet'}
              {postedOn.length > 0 && <> · on {postedOn.map((p) => PLATFORM_NAMES[p]).join(', ')}</>}
            </span>
          </span>
          </div>
        </td>
        <td><StatusPill status={status} /></td>
        <td><PartStrip parts={marks.parts} /></td>
        <td>{plat('tiktok')}</td>
        <td>{plat('facebook')}</td>
        <td>{plat('youtube')}</td>
        <td class="mono nowrap">{clock(job.durationSec)}</td>
        <td class="mono nowrap">{used ? size(used.bytes) : '–'}</td>
        <td class="mono nowrap">{shortDate(job.createdAt)}</td>
        <td>
          <div class="libacts">
            {first && <Button kind="ghost" size="sm" icon="play" focusKey={focusKey} ariaLabel={`Watch ${first.title} of ${job.title}`} onClick={() => playPart(job.videoId, first.id, { title: job.title, partTitle: first.title }, { opener: focusKey })} />}
            {next}
            <Menu label={`More actions for ${job.title}`} items={more} />
          </div>
        </td>
      </tr>
      {(ask || reveal.error || mark.error) && (
        <tr class="libconfirm">
          <td colSpan={11}>
            {ask && (
              <Confirm
                text={`Delete “${job.title}” and its ${files} files? They go to the Trash.${runningThis ? ' Its render is stopped first.' : queued ? ' It leaves the queue.' : ''}`}
                yesLabel="Yes, delete" busyLabel="Deleting…" busy={del.busy} onYes={() => void del.run()} onNo={() => setAsk(false)} error={del.error}
              />
            )}
            <ErrorBox message={reveal.error || mark.error} />
          </td>
        </tr>
      )}
    </>
  );
}
