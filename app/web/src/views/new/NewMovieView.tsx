import { useEffect } from 'preact/hooks';
import type { NewStep } from '../../logic/route.js';
import { dataStore } from '../../state/data.js';
import { draftStore, ensureDraftOptions, reconcile, resumeServerLoad } from '../../state/draft.js';
import { useStore } from '../../state/store.js';
import { focusView } from '../../router.js';
import { NewPage } from './NewColumns.js';

export function NewMovieView({ step }: { step: NewStep }) {
  const settings = useStore(dataStore, (s) => s.settings);
  const rerun = useStore(draftStore, (s) => !!s.rerunOf);
  useEffect(() => void resumeServerLoad(), []);
  useEffect(() => {
    if (step !== 'source') requestAnimationFrame(() => focusView({ name: 'new', step }));
    // First draw only eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!settings]);
  useEffect(() => {
    ensureDraftOptions();
    reconcile();
  }, [settings]);
  return (
    <>
      <h1 data-heading tabIndex={-1}>{rerun ? 'Render again' : 'New movie'}</h1>
      <NewPage />
    </>
  );
}
