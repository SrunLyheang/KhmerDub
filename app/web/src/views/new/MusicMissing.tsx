import { withoutMusic } from '../../logic/loadErrors.js';
import { draftStore, retryLoad, setOptions } from '../../state/draft.js';
import { scrollToSection } from '../../state/scroll.js';
import { Button } from '../../ui/Button.js';

export function MusicMissing({ file }: { file: string }) {
  return (
    <div class="stack">
      <p class="errorbox" role="alert">
        Your music track “{file}” is not in app/music/.
      </p>
      <div class="btn-row">
        <Button
          icon="redo"
          onClick={() => {
            const options = draftStore.get().options;
            if (options) setOptions(withoutMusic(options));
            retryLoad();
          }}
        >
          Use no music
        </Button>
        <Button kind="ghost" icon="arrow" href="#new/look" onClick={() => scrollToSection('look-sound')}>Pick another in Look & sound</Button>
      </div>
    </div>
  );
}
