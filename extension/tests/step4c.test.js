import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTE_COLORS,
  DEFAULT_NOTE_SIZE,
  MIN_NOTE_SIZE,
  getNoteTheme,
} from '../src/constants.js';

test('Step 4C paper palette defines exact colours and matching dots', () => {
  const byId = Object.fromEntries(NOTE_COLORS.map((c) => [c.id, [c.bg, c.dot]]));
  assert.deepEqual(byId, {
    butter: ['#FFF3B8', '#E0B020'],
    peach: ['#FFE0CC', '#E8834A'],
    rose: ['#FBDDE3', '#D9647E'],
    sage: ['#DDEBD3', '#6E9F58'],
    sky: ['#D8E9F7', '#4A8FC7'],
    paper: ['#FAF8F3', '#8A8578'],
  });
});

test('Step 4C dimensions match 320x300 default and 280x220 minimum', () => {
  assert.deepEqual(DEFAULT_NOTE_SIZE, { width: 320, height: 300 });
  assert.deepEqual(MIN_NOTE_SIZE, { width: 280, height: 220 });
});

test('legacy Step 2/3/4 note and dot colours map to the closest new paper colour', () => {
  assert.equal(getNoteTheme('#fef9c3').id, 'butter');
  assert.equal(getNoteTheme('#eab308').id, 'butter');
  assert.equal(getNoteTheme('#f59e0b').id, 'butter');
  assert.equal(getNoteTheme('#ffedd5').id, 'peach');
  assert.equal(getNoteTheme('#fce7f3').id, 'rose');
  assert.equal(getNoteTheme('#dcfce7').id, 'sage');
  assert.equal(getNoteTheme('#dbeafe').id, 'sky');
  assert.equal(getNoteTheme('#3b82f6').id, 'sky');
  assert.equal(getNoteTheme('#f1f5f9').id, 'paper');
});

test('unknown hex colours fall back to the nearest paper colour by RGB distance', () => {
  assert.equal(getNoteTheme('#d7ecfa').id, 'sky');
  assert.equal(getNoteTheme('#dfeed5').id, 'sage');
  assert.equal(getNoteTheme('#fdf8f2').id, 'paper');
  assert.equal(getNoteTheme(undefined).id, 'butter');
});
