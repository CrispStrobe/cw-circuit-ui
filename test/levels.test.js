/** Levels, not ages: one five-step scale for examples, trails and lessons. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LEVEL_MAX, LEVEL_LABELS, LEVEL_COLORS, levelOf, levelLabel, levelStars, trailLevelRange, trailLevelText }
  from '../src/model/levels.js';

test('five levels, labelled in both languages and coloured', () => {
  assert.equal(LEVEL_MAX, 5);
  for (let n = 1; n <= 5; n++) {
    assert.ok(LEVEL_LABELS.en[n] && LEVEL_LABELS.de[n] && LEVEL_COLORS[n], `level ${n}`);
  }
  assert.equal(levelLabel(4, 'de-DE'), 'Fortgeschritten');
  assert.equal(levelLabel(1, 'en'), 'Discover');
});

test('stars cover 1..5 and never repeat a negative count', () => {
  // The catalogue drew '☆'.repeat(3 - d): a RangeError for the 135 examples at 4 or 5,
  // which the trail reader hit on 76-multimeter.
  assert.equal(levelStars(1), '★☆☆☆☆');
  assert.equal(levelStars(4), '★★★★☆');
  assert.equal(levelStars(5), '★★★★★');
  for (const bad of [0, 6, -1, 2.5, '12+', null, undefined]) {
    assert.equal(levelStars(bad), '', String(bad));
    assert.equal(levelOf(bad), 0, String(bad));
  }
  assert.equal(levelOf('3'), 3);
});

test('a trail shows the level range of its stations, a station level overriding its example', () => {
  const examples = new Map([['a', { difficulty: 1 }], ['b', { difficulty: 4 }], ['c', { difficulty: 3 }]]);
  const trail = { chapters: [
    { stations: [{ example: 'a' }, { interlude: { en: 'x' } }] },
    { stations: [{ example: 'b' }, { example: 'c', level: 5 }, { example: 'missing' }] },
  ] };
  assert.deepEqual(trailLevelRange(trail, examples), [1, 5]);
  assert.equal(trailLevelText([1, 5], 'en'), 'Discover – Research');
  assert.equal(trailLevelText([2, 2], 'de'), 'Grundlagen');
  assert.equal(trailLevelRange({ chapters: [{ stations: [{ interlude: {} }] }] }, examples), null);
  assert.equal(trailLevelText(null, 'en'), '');
});

test('the catalogue and the trail reader show levels, not ages', () => {
  for (const file of ['ExamplesBrowser.jsx', 'CodexBrowser.jsx']) {
    const src = readFileSync(new URL(`../src/components/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /meta\.age|\.audience\b|'☆'\.repeat\(3/, `${file} still shows an age or a 3-step scale`);
    assert.match(src, /levelStars\(/, `${file} draws its stars from the shared scale`);
  }
});
