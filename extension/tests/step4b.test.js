import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDrawing,
  hasDrawingStrokes,
  createDrawingHistory,
  findStrokeIndexAtPoint,
  strokeToSvgPath,
  getStrokeOpacity,
  getDrawingBounds,
  buildToolCursor,
} from '../src/drawing.js';
import {
  createEmptyDoc,
  textToTipTapDoc,
  ensureTipTapDoc,
  extractPlainTextFromDoc,
  isDocEmpty,
} from '../src/docUtils.js';

const samplePenStroke = {
  id: 'stroke-pen-1',
  tool: 'pen',
  color: '#2563eb',
  size: 6,
  simulatePressure: false,
  points: [
    [10, 20, 0.4],
    [30, 22, 0.6],
    [60, 25, 0.8],
  ],
};

const sampleHighlighterStroke = {
  id: 'stroke-hi-1',
  tool: 'highlighter',
  color: '#ca8a04',
  size: 6,
  simulatePressure: false,
  points: [
    [10, 80, 0.5],
    [80, 80, 0.5],
  ],
};

test('normalizeDrawing handles missing/legacy notes without crashing', () => {
  assert.deepEqual(normalizeDrawing(undefined), { version: 1, strokes: [] });
  assert.deepEqual(normalizeDrawing(null), { version: 1, strokes: [] });
  assert.deepEqual(normalizeDrawing({ strokes: [{ bad: true }] }), {
    version: 1,
    strokes: [],
  });
});

test('saving and restoring vector strokes preserves tool, colour, size, and rounded points', () => {
  const saved = normalizeDrawing({
    version: 1,
    strokes: [
      {
        ...samplePenStroke,
        points: [
          [10.123, 20.456, 0.444],
          [30.987, 22.111, 0.678],
        ],
      },
      sampleHighlighterStroke,
    ],
  });

  // Simulate JSON round-trip through chrome.storage.local
  const restored = normalizeDrawing(JSON.parse(JSON.stringify(saved)));

  assert.equal(hasDrawingStrokes(restored), true);
  assert.equal(restored.strokes.length, 2);
  assert.deepEqual(restored.strokes[0].points, [
    [10.1, 20.5, 0.44],
    [31, 22.1, 0.68],
  ]);
  assert.equal(restored.strokes[0].color, '#2563eb');
  assert.equal(restored.strokes[1].tool, 'highlighter');

  // Both strokes produce valid SVG paths via perfect-freehand
  const penPath = strokeToSvgPath(restored.strokes[0]);
  const hiPath = strokeToSvgPath(restored.strokes[1]);
  assert.ok(penPath.startsWith('M ') && penPath.endsWith('Z'));
  assert.ok(hiPath.startsWith('M ') && hiPath.endsWith('Z'));
  assert.equal(getStrokeOpacity(restored.strokes[0]), 1);
  assert.ok(getStrokeOpacity(restored.strokes[1]) < 1);
});

test('undo, redo, and clear restore exact stroke history', () => {
  const history = createDrawingHistory(null);
  assert.equal(history.canUndo(), false);
  assert.equal(history.canRedo(), false);

  history.pushStroke(samplePenStroke);
  history.pushStroke(sampleHighlighterStroke);
  assert.equal(history.get().strokes.length, 2);
  assert.equal(history.canUndo(), true);

  // Undo second stroke
  const afterUndo1 = history.undo();
  assert.equal(afterUndo1.strokes.length, 1);
  assert.equal(afterUndo1.strokes[0].id, 'stroke-pen-1');
  assert.equal(history.canRedo(), true);

  // Redo brings it back
  const afterRedo = history.redo();
  assert.equal(afterRedo.strokes.length, 2);
  assert.equal(afterRedo.strokes[1].id, 'stroke-hi-1');

  // Clear removes all strokes and undo restores them
  const afterClear = history.clear();
  assert.equal(afterClear.strokes.length, 0);
  const restoredFromClear = history.undo();
  assert.equal(restoredFromClear.strokes.length, 2);
});

test('eraser removes the whole topmost stroke under pointer and supports undo', () => {
  const overlapping = {
    id: 'stroke-top',
    tool: 'pen',
    color: '#dc2626',
    size: 6,
    points: [
      [15, 21, 0.5],
      [55, 21, 0.5],
    ],
  };

  const history = createDrawingHistory({
    version: 1,
    strokes: [samplePenStroke, overlapping, sampleHighlighterStroke],
  });

  // Hit near (35, 21) -> should match topmost stroke ('stroke-top')
  assert.equal(findStrokeIndexAtPoint(history.get(), 35, 21, 6), 1);

  // Miss far away -> returns null / -1
  assert.equal(history.eraseAt(200, 200, 6), null);

  // Erase removes the entire overlapping stroke, keeping the other two intact
  const afterErase = history.eraseAt(35, 21, 6);
  assert.equal(afterErase.strokes.length, 2);
  assert.deepEqual(
    afterErase.strokes.map((s) => s.id),
    ['stroke-pen-1', 'stroke-hi-1']
  );

  // Undo brings the erased stroke right back
  const afterUndo = history.undo();
  assert.equal(afterUndo.strokes.length, 3);
  assert.equal(afterUndo.strokes[1].id, 'stroke-top');
});

test('drawing bounds keep off-viewport strokes intact when note is resized smaller', () => {
  const farStroke = {
    id: 'far',
    tool: 'pen',
    color: '#1f2937',
    size: 6,
    points: [[420, 380, 0.5]],
  };
  const bounds = getDrawingBounds({ version: 1, strokes: [farStroke] });
  assert.ok(bounds.maxX > 420);
  assert.ok(bounds.maxY > 380);
});

test('buildToolCursor produces distinct SVG data URIs for pen, highlighter, and eraser', () => {
  const pen = buildToolCursor({ tool: 'pen', color: '#dc2626', size: 6 });
  const hi = buildToolCursor({ tool: 'highlighter', color: '#ca8a04', size: 6 });
  const er = buildToolCursor({ tool: 'eraser', color: '#1f2937', size: 6 });
  assert.ok(pen.includes('data:image/svg+xml') && pen.includes('%23dc2626'));
  assert.ok(hi.includes('fill-opacity%3D%220.35%22'));
  assert.ok(er.includes('stroke-dasharray'));
});

test('TipTap doc utils allow drawing-only notes and migrate legacy Step 2/3 text notes', () => {
  const emptyDoc = createEmptyDoc();
  assert.equal(isDocEmpty(emptyDoc), true);

  const migrated = ensureTipTapDoc({ text: 'Line one\nLine two' });
  assert.equal(migrated.type, 'doc');
  assert.equal(extractPlainTextFromDoc(migrated), 'Line one\nLine two');
  assert.equal(isDocEmpty(textToTipTapDoc('Hello')), false);

  // Drawing-only note is valid when drawing has strokes
  const drawingOnly = normalizeDrawing({ version: 1, strokes: [samplePenStroke] });
  assert.equal(isDocEmpty(emptyDoc) && !hasDrawingStrokes(drawingOnly), false);
});
