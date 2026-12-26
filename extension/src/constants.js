// Shared styling constants for StickyDot notes (Step 4C paper palette).

export const NOTE_COLORS = [
  {
    id: 'butter',
    label: 'Butter',
    bg: '#FFF3B8',
    dot: '#E0B020',
    scrollThumb: 'rgba(138, 108, 18, 0.28)',
    scrollThumbHover: 'rgba(138, 108, 18, 0.45)',
  },
  {
    id: 'peach',
    label: 'Peach',
    bg: '#FFE0CC',
    dot: '#E8834A',
    scrollThumb: 'rgba(154, 78, 36, 0.28)',
    scrollThumbHover: 'rgba(154, 78, 36, 0.45)',
  },
  {
    id: 'rose',
    label: 'Rose',
    bg: '#FBDDE3',
    dot: '#D9647E',
    scrollThumb: 'rgba(148, 60, 82, 0.28)',
    scrollThumbHover: 'rgba(148, 60, 82, 0.45)',
  },
  {
    id: 'sage',
    label: 'Sage',
    bg: '#DDEBD3',
    dot: '#6E9F58',
    scrollThumb: 'rgba(66, 104, 50, 0.28)',
    scrollThumbHover: 'rgba(66, 104, 50, 0.45)',
  },
  {
    id: 'sky',
    label: 'Sky',
    bg: '#D8E9F7',
    dot: '#4A8FC7',
    scrollThumb: 'rgba(46, 94, 138, 0.28)',
    scrollThumbHover: 'rgba(46, 94, 138, 0.45)',
  },
  {
    id: 'paper',
    label: 'Paper',
    bg: '#FAF8F3',
    dot: '#8A8578',
    scrollThumb: 'rgba(90, 86, 76, 0.25)',
    scrollThumbHover: 'rgba(90, 86, 76, 0.42)',
  },
];

export const DEFAULT_NOTE_COLOR = NOTE_COLORS[0]; // Butter
export const INK_COLOR = '#2B2A27';

// Map legacy Step 2/3/4 note and dot colours directly to the new calm palette.
const LEGACY_COLOR_TO_ID = {
  '#fef9c3': 'butter',
  '#fef08a': 'butter',
  '#eab308': 'butter',
  '#f59e0b': 'butter',
  '#fff59d': 'butter',
  '#ffedd5': 'peach',
  '#fed7aa': 'peach',
  '#f97316': 'peach',
  '#fce7f3': 'rose',
  '#fbcfe8': 'rose',
  '#ec4899': 'rose',
  '#dcfce7': 'sage',
  '#bbf7d0': 'sage',
  '#22c55e': 'sage',
  '#dbeafe': 'sky',
  '#bfdbfe': 'sky',
  '#3b82f6': 'sky',
  '#f1f5f9': 'paper',
  '#e2e8f0': 'paper',
  '#64748b': 'paper',
};

function parseHexRgb(hex) {
  if (typeof hex !== 'string') return null;
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function colorDistanceSq(a, b) {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

/**
 * Resolve any saved colour (new or legacy hex) to the closest new paper theme
 * without changing note content or drawings.
 */
export function getNoteTheme(backgroundColor) {
  if (!backgroundColor) return DEFAULT_NOTE_COLOR;
  const lower = String(backgroundColor).trim().toLowerCase();

  const exact = NOTE_COLORS.find(
    (c) => c.bg.toLowerCase() === lower || c.dot.toLowerCase() === lower
  );
  if (exact) return exact;

  const legacyId = LEGACY_COLOR_TO_ID[lower];
  if (legacyId) {
    return NOTE_COLORS.find((c) => c.id === legacyId) || DEFAULT_NOTE_COLOR;
  }

  // Fallback: match nearest new paper colour (or dot colour) by RGB distance.
  const targetRgb = parseHexRgb(lower);
  if (!targetRgb) return DEFAULT_NOTE_COLOR;

  let best = DEFAULT_NOTE_COLOR;
  let bestDist = Infinity;
  for (const theme of NOTE_COLORS) {
    const bgRgb = parseHexRgb(theme.bg);
    const dotRgb = parseHexRgb(theme.dot);
    const d = Math.min(
      bgRgb ? colorDistanceSq(targetRgb, bgRgb) : Infinity,
      dotRgb ? colorDistanceSq(targetRgb, dotRgb) : Infinity
    );
    if (d < bestDist) {
      bestDist = d;
      best = theme;
    }
  }
  return best;
}

// 5 fonts already available on most computers.
export const FONTS = [
  { label: 'Arial', value: 'Arial, Helvetica, sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
  { label: 'Verdana', value: 'Verdana, Geneva, sans-serif' },
  { label: 'Trebuchet', value: '"Trebuchet MS", Helvetica, sans-serif' },
  { label: 'Courier', value: '"Courier New", Courier, monospace' },
];

export const TEXT_SIZES = [
  { label: 'Small', value: '13px' },
  { label: 'Medium', value: '16px' },
  { label: 'Large', value: '19px' },
  { label: 'Extra large', value: '23px' },
];

export const TEXT_COLOR_SWATCHES = [
  { label: 'Ink', value: '#2B2A27' },
  { label: 'Stone', value: '#6B665C' },
  { label: 'Brick', value: '#B44237' },
  { label: 'Ocean', value: '#2B6294' },
  { label: 'Forest', value: '#3F6F36' },
  { label: 'Plum', value: '#7A4367' },
];

export const HIGHLIGHT_SWATCHES = [
  { label: 'Lemon', value: '#FFF0A0' },
  { label: 'Apricot', value: '#FFD7B8' },
  { label: 'Blush', value: '#F8CCD8' },
  { label: 'Mint', value: '#CCE8BE' },
  { label: 'Ice', value: '#C6E2F7' },
  { label: 'None', value: '' },
];

export const DRAW_COLORS = [
  { label: 'Ink', value: '#2B2A27' },
  { label: 'Brick', value: '#C24136' },
  { label: 'Blue', value: '#2F6DA8' },
  { label: 'Green', value: '#467D42' },
  { label: 'Ochre', value: '#C97B2E' },
  { label: 'Gold', value: '#C49A18' },
];

export const DRAW_THICKNESSES = [
  { id: 'thin', label: 'Thin', size: 3 },
  { id: 'medium', label: 'Medium', size: 6 },
  { id: 'thick', label: 'Thick', size: 12 },
];

export const DEFAULT_NOTE_SIZE = { width: 320, height: 300 };
export const MIN_NOTE_SIZE = { width: 280, height: 220 };
