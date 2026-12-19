import { useEffect, useRef } from 'preact/hooks';
import { Button } from '../../ui/Button.js';

// Every key of the part editor, opened with ? (Esc or the button closes it).
const KEYS: [string, string][] = [
  ['Space', 'Play / pause'],
  ['← →', 'One frame back / on (Shift: 1 s)'],
  ['↑ ↓', 'Previous / next edit point (cut, caption or text start)'],
  ['Home / End', 'Start / end of the part'],
  ['⌘/Ctrl + B', 'Split the video at the playhead'],
  ['Q', 'Delete from the start of this piece to the playhead'],
  ['W', 'Delete from the playhead to the end of this piece'],
  ['Delete', 'Delete the selected piece or text'],
  ['[  ]', 'Set the selected caption or text to start / end at the playhead'],
  ['⌘/Ctrl + Z', 'Undo (Shift: redo)'],
  ['Wheel', 'Move along the timeline'],
  ['⌘/Ctrl + wheel', 'Zoom the timeline in / out at the pointer'],
  ['Alt while dragging', 'No snapping for this drag'],
  ['Double-click a block', 'Edit its text'],
  ['?', 'This list'],
];

export function EditorKeys({ onClose }: { onClose: () => void }) {
  const close = useRef<HTMLDivElement>(null);
  useEffect(() => {
    close.current?.querySelector('button')?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div class="busy-screen" role="dialog" aria-modal="true" aria-label="Keyboard keys" onClick={onClose}>
      <div class="ce-keys" onClick={(e) => e.stopPropagation()}>
        <h2>Keyboard keys</h2>
        <dl>
          {KEYS.map(([k, what]) => (
            <div key={k}>
              <dt><kbd>{k}</kbd></dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
        <div class="card-actions" ref={close}>
          <Button kind="primary" onClick={onClose}>Close</Button>
        </div>
      </div>
    </div>
  );
}
