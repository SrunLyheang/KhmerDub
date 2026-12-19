import type { Episode, Language, Progress } from '../../api/types.js';
import { languageLabel } from '../../logic/catalog.js';
import { withSpoken } from '../../logic/options.js';
import { enterRerun } from '../../state/draft.js';
import { resumeMovie } from '../../state/movie.js';
import { useAction } from '../../state/useAction.js';
import { Button } from '../../ui/Button.js';
import { ErrorBox } from '../../ui/ErrorBox.js';

export function LanguageAsk({ progress, part, anythingRuns }: { progress: Progress; part: Episode; anythingRuns: boolean }) {
  const heard = languageLabel(part.heard as Language);
  const picked = languageLabel(progress.options.recognition.sourceLanguage);
  const goAhead = useAction(async () => resumeMovie(progress.videoId, (r) => (r.started ? `Making ${part.title} in ${picked}.` : 'Added to the queue.'), true));
  const again = () => {
    const spoken = part.heard === 'en' ? 'en' : part.heard === 'zh-cn' ? 'zh' : null;
    enterRerun(spoken ? { ...progress, options: withSpoken(progress.options, spoken) } : progress);
  };
  return (
    <section class="card banner banner-warn" aria-labelledby="lang-h">
      <h2 id="lang-h">This sounds like {heard}</h2>
      <p>Before making {part.title}, the app listened to the audio. It sounds like <b>{heard}</b>, but the spoken language is set to <b>{picked}</b>. Nothing was made yet.</p>
      <div class="btn-row">
        <Button kind="primary" icon="redo" onClick={again}>Render again in {heard}</Button>
        <Button icon="play" busy={goAhead.busy} busyLabel="Starting…" onClick={() => void goAhead.run()}>Go ahead in {picked}</Button>
      </div>
      {anythingRuns && <p class="hint">Go ahead adds it to the queue: another movie is running.</p>}
      <ErrorBox message={goAhead.error} />
    </section>
  );
}
