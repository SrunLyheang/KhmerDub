import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGlossary } from '../../../src/translate/review.js';
import { parseGlossary, removeTerm } from './glossary.js';

const text = '王总=លោកប្រធានវ៉ាង\n弟弟=ប្អូនប្រុស\n小姐=កញ្ញា\n';

test('parseGlossary agrees with the server on valid text', () => {
  const server = checkGlossary(text);
  assert.equal(server, text);
  assert.deepEqual(parseGlossary(text).map((t) => t.line).join('\n') + '\n', server);
  assert.deepEqual(parseGlossary('bad line\na=b\n'), [{ zh: 'a', km: 'b', line: 'a=b' }]);
});

test('removeTerm removes exactly one line', () => {
  assert.equal(removeTerm(text, '弟弟'), '王总=លោកប្រធានវ៉ាង\n小姐=កញ្ញា\n');
  assert.equal(removeTerm(text, '无'), text);
  assert.equal(removeTerm('a=b\n', 'a'), '');
  assert.equal(removeTerm('a=b\na=c\n', 'a'), 'a=c\n');
});
