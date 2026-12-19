import { useEffect, useState } from 'preact/hooks';
import * as api from '../../api/client.js';
import type { CaptionSettings, Platform } from '../../api/types.js';
import { render } from '../../../../src/posting/captionText.js';
import { PLATFORM_NAMES } from '../../logic/schedule.js';
import { Button } from '../../ui/Button.js';
import { Card } from '../../ui/Card.js';
import { ErrorBox } from '../../ui/ErrorBox.js';
import { Field } from '../../ui/Field.js';
import { useAction } from '../../state/useAction.js';

const SAMPLE = { en: 'Days Before Her "Worthless" Husband Became a Billionaire', km: 'មុនពេលប្តីគ្មានតម្លៃក្លាយជាមហាសេដ្ឋី' };
const ALL: Platform[] = ['tiktok', 'facebook', 'youtube'];
const HASHTAG_HINT: Record<Platform, string> = {
  tiktok: 'On the last line of the TikTok text. Separate them with spaces.',
  facebook: 'On the last line of the Facebook text. One or two work best there.',
  youtube: 'On the last line of every YouTube description (the full video, or a movie in one part). YouTube shows the first 3 above the title.',
};

export function CaptionsSection() {
  const [saved, setSaved] = useState<{ captions: CaptionSettings; defaults: CaptionSettings } | null>(null);
  const [c, setC] = useState<CaptionSettings>({ template: '', hashtags: { facebook: '', tiktok: '', youtube: '' }, youtubeBody: '' });
  const load = useAction(async () => {
    const r = await api.getCaptions();
    setSaved(r);
    setC(r.captions);
  });
  useEffect(() => void load.run(), []);
  const save = useAction(async () => {
    const r = await api.putCaptions(c);
    setSaved(r);
    setC(r.captions);
    return 'Captions saved. New drafts use them; "Write caption again" updates a planned one.';
  });
  const changed = saved && (c.template !== saved.captions.template || c.youtubeBody !== saved.captions.youtubeBody || ALL.some((p) => c.hashtags[p] !== saved.captions.hashtags[p]));
  return (
    <Card id="settings-captions" title="Captions" tabbableHeading>
      <p class="hint">
        Every new post gets one text per platform: this caption line first, then a text DeepSeek writes for that platform (a hook on TikTok, a setup and a question on Facebook, a description on YouTube), then that platform's hashtags. Use {'{part}'} for the part number (in Khmer digits), {'{titleEn}'} and {'{titleKm}'} for the movie's titles.
      </p>
      {!saved ? (
        <p class="muted" role="status">Loading…</p>
      ) : (
        <form class="sch-form" onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
          <Field label="Caption line" id="cap-template">
            <input id="cap-template" class="km" type="text" value={c.template} onInput={(e) => setC({ ...c, template: e.currentTarget.value })} />
          </Field>
          {ALL.map((p) => (
            <Field key={p} label={`${PLATFORM_NAMES[p]} hashtags`} id={`cap-hashtags-${p}`} hint={HASHTAG_HINT[p]}>
              <input id={`cap-hashtags-${p}`} class="km" type="text" value={c.hashtags[p]} onInput={(e) => setC({ ...c, hashtags: { ...c.hashtags, [p]: e.currentTarget.value } })} />
            </Field>
          ))}
          <Field label="YouTube description" id="cap-yt-body" hint="Every video's YouTube description, under the hashtags and the title line. On a post, Write description with DeepSeek replaces it for that video with one written from its story.">
            <textarea id="cap-yt-body" class="km" rows={8} value={c.youtubeBody} onInput={(e) => setC({ ...c, youtubeBody: e.currentTarget.value })} />
          </Field>
          {(['tiktok', 'facebook'] as const).map((p) => (
            <div class="field" key={p}>
              <span class="label">{PLATFORM_NAMES[p]} preview (Part 4, without DeepSeek's text)</span>
              <p class="cap-preview km">{render(c, 4, SAMPLE, false, p)}</p>
            </div>
          ))}
          <p class="hint">YouTube gets the whole movie, so its text starts with the Khmer title instead of the caption line.</p>
          <div class="btn-row">
            <Button kind="primary" type="submit" icon="check" busy={save.busy} busyLabel="Saving…" disabled={!changed}>Save</Button>
            <Button kind="ghost" icon="undo" onClick={() => setC(saved.defaults)}>Use the default</Button>
          </div>
        </form>
      )}
      <ErrorBox message={load.error || save.error} />
    </Card>
  );
}
