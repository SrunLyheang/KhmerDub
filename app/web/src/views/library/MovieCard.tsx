import type { Disk, HistoryJob, Platform } from '../../api/types.js';
import { clock, plural, shortDate, size } from '../../logic/format.js';
import { PLATFORM_NAMES } from '../../logic/schedule.js';
import { inShow, marksText, type MovieMarks } from '../../logic/library.js';
import type { Tone } from '../../logic/status.js';
import { Button } from '../../ui/Button.js';
import { Icon } from '../../ui/Icon.js';
import { PartMarkPill } from '../../ui/PartMarkPill.js';
import { PartStrip } from '../../ui/PartStrip.js';
import { Poster } from '../../ui/Poster.js';
import { StatusPill } from '../../ui/Pill.js';
import { playPart } from '../../state/player.js';

export function MovieCard({ job, status, disk, marks, postedOn, plan }: { job: HistoryJob; status: [string, Tone]; disk: Disk | null; marks: MovieMarks; postedOn: Platform[]; plan?: { at: string } | undefined }) {
  const used = disk?.perMovie[job.videoId];
  const first = job.episodes.find((e) => e.id === marks.parts.find((p) => p.mark === 'ready')?.id) ?? job.episodes.find((e) => e.status === 'done');
  const toPost = marks.counts.ready + marks.counts.drafted;
  const facts = [plural(marks.parts.length, 'part'), clock(job.durationSec), ...(used ? [size(used.bytes)] : []), shortDate(job.createdAt)];
  const focusKey = `watch-${job.videoId}`;
  return (
    <li class="tile">
      <a class="tile-pic" href={`#movie/${job.videoId}`} tabIndex={-1} aria-hidden="true">
        <Poster videoId={job.videoId} title={job.title} size="card" />
      </a>
      <div class="tile-body">
        <div class="tile-top">
          <a class="tile-title clamp" href={`#movie/${job.videoId}`} title={job.title}>{job.title}</a>
          <StatusPill status={status} />
        </div>
        <p class="tile-meta num">{facts.join(' · ')}</p>
        <PartStrip parts={marks.parts} />
        {marks.youtube && (
          <p class="tile-yt">
            <span class="tile-yt-name"><Icon name="youtube" size={16} /> YouTube</span>
            <PartMarkPill mark={marks.youtube} {...(job.youtubeAt ? { when: shortDate(job.youtubeAt) } : plan ? { when: shortDate(plan.at) } : {})} failedWhat="Post failed" what={marks.youtube === 'waiting' ? 'Waiting for parts' : marks.youtube === 'ready' ? 'Full video ready' : undefined} />
          </p>
        )}
        <p class={`tile-sum${marks.counts.failed ? ' is-bad' : ''}`}>{marksText(marks.counts) || 'Nothing finished yet'}
          {postedOn.length > 0 && <span class="tile-on"> · on {postedOn.map((p) => PLATFORM_NAMES[p]).join(', ')}</span>}
        </p>
        <div class="tile-acts">
          {first && (
            <Button kind="ghost" icon="play" focusKey={focusKey} ariaLabel={`Watch ${first.title} of ${job.title}`} onClick={() => playPart(job.videoId, first.id, { title: job.title, partTitle: first.title }, { opener: focusKey })}>
              Watch
            </Button>
          )}
          {marks.youtube === 'ready' && (
            <Button kind="ghost" icon="youtube" href="#schedule" ariaLabel={`Plan the full video of ${job.title} for YouTube`}>
              YouTube
            </Button>
          )}
          {inShow('scheduled', marks, false) && (
            <Button kind="ghost" icon="clock" href={`#schedule/${job.videoId}`} ariaLabel={`See where ${job.title} is on the schedule`}>
              On schedule
            </Button>
          )}
          {toPost > 0 && (
            <Button kind="secondary" icon="calendar" href="#schedule" ariaLabel={`Post or schedule ${plural(toPost, 'part')} of ${job.title}`}>
              Post {plural(toPost, 'part')}
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}
