// Matches Step 4C paper colours and note size defaults in extension/src/constants.js.

export const PAPER_COLORS = [
  { id: 'butter', bg: '#FFF3B8', dot: '#E0B020' },
  { id: 'peach', bg: '#FFE0CC', dot: '#E8834A' },
  { id: 'rose', bg: '#FBDDE3', dot: '#D9647E' },
  { id: 'sage', bg: '#DDEBD3', dot: '#6E9F58' },
  { id: 'sky', bg: '#D8E9F7', dot: '#4A8FC7' },
  { id: 'paper', bg: '#FAF8F3', dot: '#8A8578' },
];

export const ALLOWED_PAPER_COLOR_SET = new Set(
  PAPER_COLORS.map((c) => c.bg.toUpperCase())
);

export const DEFAULT_BACKGROUND_COLOR = '#FFF3B8'; // Butter
export const DEFAULT_NOTE_SIZE = { width: 320, height: 300 };
export const MIN_NOTE_SIZE = { width: 280, height: 220 };
export const MAX_NOTE_SIZE = { width: 1200, height: 1000 };

export const LIMITS = {
  maxNameLength: 80,
  maxEmailLength: 160,
  minPasswordLength: 6,
  maxPasswordLength: 128,
  maxClientIdLength: 100,
  maxUrlLength: 2048,
  maxTitleLength: 300,
  maxSelectedTextLength: 5000,
  maxContextLength: 200,
  maxPlainTextLength: 20000,
  maxTipTapBytes: 200 * 1024,
  maxStrokes: 200,
  maxPointsPerStroke: 2000,
  maxTotalPoints: 15000,
  maxStrokeSize: 40,
  maxSearchLength: 200,
};

export function createEmptyTipTapDoc() {
  return {
    type: 'doc',
    content: [{ type: 'paragraph' }],
  };
}

export function createEmptyDrawing() {
  return { version: 1, strokes: [] };
}
