import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackDrag } from './trackDrag.js';

test('trackDrag: moves are followed until the drag ends, whichever way it ends', () => {
  for (const endEvent of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    const el = new EventTarget();
    let n = 0;
    trackDrag(el, () => void n++);
    el.dispatchEvent(new Event('pointermove'));
    el.dispatchEvent(new Event('pointermove'));
    assert.equal(n, 2, endEvent);
    el.dispatchEvent(new Event(endEvent));
    el.dispatchEvent(new Event('pointermove'));
    assert.equal(n, 2, `${endEvent}: no move after the end`);
  }
});
