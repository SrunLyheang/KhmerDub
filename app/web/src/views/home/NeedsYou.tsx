import type { ComponentChildren } from 'preact';
import type { Tone } from '../../logic/status.js';
import * as api from '../../api/client.js';
import type { StartResult } from '../../api/types.js';
import type { InboxItem } from '../../logic/inbox.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Icon } from '../../ui/Icon.js';
import { Menu } from '../../ui/Menu.js';
import { TitleEn } from '../../ui/TitleEn.js';
import { Pill } from '../../ui/Pill.js';
import type { PlannedPost } from '../../api/types.js';
import { PLATFORM_NAMES, whenText } from '../../logic/schedule.js';
import { reasonOf } from '../schedule/NeedsAttention.js';
import type { IconName } from '../../ui/Icon.js';
import { refreshLibrary } from '../../state/data.js';
import { liveStore } from '../../state/live.js';
import { resumeMovie, setPartSkipped } from '../../state/movie.js';
import { checkLook } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { useAction } from '../../state/useAction.js';
import { plural } from '../../logic/format.js';
import { urlFor } from '../../logic/links.js';
import { CheckButton } from '../shared/CheckButton.js';

function Item({ item }: { item: InboxItem }) {
  const running = useStore(liveStore, (s) => !!s.snap?.running);
  const resume = useAction(async () => {
    if (item.kind !== 'failed') return;
    return resumeMovie(item.videoId, (r: StartResult) => (r.started ? `Trying ${item.epTitle} again.` : r.added ? 'Added to the queue: it runs after the current one.' : 'Already in the queue.'));
  });
  const skip = useAction(async () => {
    if (item.kind !== 'failed') return;
    return setPartSkipped(item.videoId, item.epId, true, `${item.epTitle} skipped: Resume makes the rest.`);
  });
  const retry = useAction(async () => {
    if (item.kind !== 'startFailed') return;
    const r = await api.retryQueueRow(item.rowId);
    void refreshLibrary();
    if (item.kind === 'startFailed' && item.download) return 'Downloading again.';
    return r.started ? 'Starting…' : r.added ? 'Added to the queue.' : 'Already in the queue.';
  });
  const drop = useAction(async () => {
    if (item.kind !== 'startFailed') return;
    await api.queue('remove', { id: item.rowId });
    return 'Removed.';
  });

  let text, sub, actions, tone: Tone, icon: IconName;
  switch (item.kind) {
    case 'part1':
      [tone, icon] = ['warn', item.stopped ? 'stop' : 'eye'];
      text = item.stopped ? 'Part 1 stopped' : 'Part 1 is ready to check';
      sub = item.stopped ? 'The parts are cut and kept. Change the settings, then make Part 1 again.' : 'Watch it, then continue the rest or change the settings. The parts stay cut.';
      actions = item.stopped
        ? <Button kind="primary" size="sm" icon="sliders" href={`#movie/${item.videoId}/settings`}>Change settings</Button>
        : <Button kind="primary" size="sm" icon="eye" href={`#movie/${item.videoId}`}>Check Part 1</Button>;
      break;
    case 'review':
      [tone, icon] = ['accent', 'sub'];
      text = <>Translation to check · {plural(item.count, 'part')} wait{item.count === 1 ? 's' : ''}</>;
      sub = 'Read the Khmer lines, fix them, then approve to make the voice.';
      actions = <CheckButton id={item.videoId} ep={item.firstEp} kind="primary" size="sm" />;
      break;
    case 'failed':
      [tone, icon] = ['error', 'alert'];
      text = `${item.epTitle} failed`;
      sub = item.reason;
      actions = (
        <>
          <Button kind="primary" size="sm" icon="redo" busy={resume.busy} busyLabel="Trying again…" onClick={() => void resume.run()}>Try again from {item.epTitle}</Button>
          <Menu
            label={`More actions for ${item.title}`}
            items={[{ label: 'Skip this part', icon: 'ban', onSelect: () => void skip.run(), disabled: running, disabledReason: 'Wait until nothing is running' }]}
          />
          <Button kind="ghost" size="sm" href={`#movie/${item.videoId}`}>Open movie</Button>
        </>
      );
      break;
    case 'startFailed':
      [tone, icon] = ['error', 'alert'];
      text = item.download ? 'Could not download' : 'Could not start';
      sub = item.reason;
      actions = urlFor(item.videoId) ? (
        <>
          <Button kind="primary" size="sm" icon="redo" busy={retry.busy} busyLabel="Trying again…" onClick={() => void retry.run()}>Try again</Button>
          {item.download && <Button kind="ghost" size="sm" icon="x" busy={drop.busy} onClick={() => void drop.run()}>Remove</Button>}
        </>
      ) : (
        <span class="hint">Add the file again in New movie.</span>
      );
      break;
    case 'look':
      [tone, icon] = ['warn', 'sliders'];
      text = 'Set strip & crop';
      sub = 'Downloaded. Set the subtitle strip and crop, then Continue: it renders after that.';
      actions = <Button kind="primary" size="sm" icon="sliders" onClick={() => checkLook(item.row)}>Set strip &amp; crop</Button>;
      break;
  }
  return (
    <NeedRow tone={tone} icon={icon} text={text} movie={<><a href={`#movie/${item.videoId}`} title={item.title}>{item.title}</a> <TitleEn text={item.title} /></>} sub={sub} actions={actions}>
      <ErrorBox message={resume.error || skip.error || retry.error || drop.error} />
    </NeedRow>
  );
}

function NeedRow({ tone, icon, text, movie, sub, actions, children }: { tone: Tone; icon: IconName; text: ComponentChildren; movie: ComponentChildren; sub: ComponentChildren; actions: ComponentChildren; children?: ComponentChildren }) {
  return (
    <li class="needsitem">
      <span class={`needs-ico tone-${tone}`} aria-hidden="true"><Icon name={icon} size={16} /></span>
      <div class="needsitem-body">
        <h3 class="needsitem-text">{text}</h3>
        <p class="needsitem-title clamp">{movie}</p>
        <p class="hint reason">{sub}</p>
        <div class="btn-row">{actions}</div>
        {children}
      </div>
    </li>
  );
}

function PostItem({ post }: { post: PlannedPost }) {
  const where = post.results.filter((r) => r.error).map((r) => PLATFORM_NAMES[r.platform]);
  return (
    <NeedRow
      tone="error"
      icon="send"
      text={`Post failed${where.length ? ` · ${where.join(', ')}` : ''}`}
      movie={<>{post.title} · {post.partTitle}</>}
      sub={<>{reasonOf(post)} <span class="num">{whenText(new Date(post.at))}</span></>}
      actions={<Button size="sm" icon="calendar" href="#schedule">Open schedule</Button>}
    />
  );
}

export function NeedsYou({ items, posts }: { items: InboxItem[]; posts: PlannedPost[] }) {
  const n = items.length + posts.length;
  if (n === 0) return null;
  return (
    <section class="card needs" aria-labelledby="needs-h">
      <header class="card-head">
        <h2 id="needs-h" class="section-title">
          Needs you <Pill tone="warn">{String(n)}</Pill>
        </h2>
      </header>
      <ul class="needslist">
        {items.map((i) => (
          <Item key={`${i.kind}-${i.videoId}`} item={i} />
        ))}
        {posts.map((p) => <PostItem key={p.id} post={p} />)}
      </ul>
    </section>
  );
}
