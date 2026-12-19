import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { EpisodePresets, Models, Options } from '../../api/types.js';
import { LookForm } from './LookForm.js';
import { PreviewPanel, type PreviewMovie } from './PreviewPanel.js';
import { useStripFinder } from './useStripFinder.js';

export function LookWorkspace({ options, onChange, movie, empty, autoOnLoad, models, presets, lengthLock }: { options: Options; onChange: (o: Options) => void; movie: PreviewMovie | null; empty: ComponentChildren; autoOnLoad: boolean; models: Models | null; presets: EpisodePresets; lengthLock?: 'cut' | 'single-only' }) {
  const finder = useStripFinder(movie, options, onChange, autoOnLoad);
  const [original, setOriginal] = useState(0);
  return (
    <div class="workspace">
      <div class="workspace-preview">
        <PreviewPanel movie={movie} options={options} onChange={onChange} finder={movie ? finder : null} empty={empty} showOriginal={original} />
      </div>
      <LookForm options={options} onChange={onChange} models={models} presets={presets} finder={movie ? finder : null} lengthLock={lengthLock} videoId={movie?.videoId} onStripTouched={finder.touched} onShowOriginal={() => setOriginal((n) => n + 1)} />
    </div>
  );
}
