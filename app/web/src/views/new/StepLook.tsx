import { useEffect } from 'preact/hooks';
import { dataStore } from '../../state/data.js';
import { draftStore, setOptions } from '../../state/draft.js';
import { openSection, takePendingSection } from '../../state/scroll.js';
import { useStore } from '../../state/store.js';
import { LookForm } from './LookForm.js';
import { PresetBar } from './PresetBar.js';
import { ResetDefaults } from './StepActions.js';
import type { PreviewMovie } from './PreviewPanel.js';
import type { StripFinder } from './useStripFinder.js';

export function StepLook({ finder, movie, onShowOriginal }: { finder: StripFinder; movie: PreviewMovie | null; onShowOriginal: () => void }) {
  const settings = useStore(dataStore, (s) => s.settings);
  const models = useStore(dataStore, (s) => s.models);
  const options = useStore(draftStore, (s) => s.options);
  const linksText = useStore(draftStore, (s) => s.linksText);
  const files = useStore(draftStore, (s) => s.files);

  useEffect(() => {
    const id = takePendingSection();
    if (id) requestAnimationFrame(() => openSection(id));
  }, []);

  if (!settings || !options) return <p class="muted" role="status">Loading…</p>;
  const onePart = files.length > 0 && files.every((f) => f.mode === 'single') && !linksText.trim();
  return (
    <>
      <div class="looktools">
        <PresetBar />
        <ResetDefaults />
      </div>
      <LookForm
        options={options}
        onChange={(o) => setOptions(o)}
        models={models}
        presets={settings.presets}
        finder={movie ? finder : null}
        lengthLock={onePart ? 'single-only' : undefined}
        videoId={movie?.videoId}
        onStripTouched={finder.touched}
        onShowOriginal={onShowOriginal}
        boxes
      />
    </>
  );
}
