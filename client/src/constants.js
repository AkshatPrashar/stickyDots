// Exact same Step 4C paper palette, fonts, and sizes as the Chrome extension.

export const NOTE_COLORS = [
  { id: 'butter', label: 'Butter', bg: '#FFF3B8', dot: '#E0B020' },
  { id: 'peach', label: 'Peach', bg: '#FFE0CC', dot: '#E8834A' },
  { id: 'rose', label: 'Rose', bg: '#FBDDE3', dot: '#D9647E' },
  { id: 'sage', label: 'Sage', bg: '#DDEBD3', dot: '#6E9F58' },
  { id: 'sky', label: 'Sky', bg: '#D8E9F7', dot: '#4A8FC7' },
  { id: 'paper', label: 'Paper', bg: '#FAF8F3', dot: '#8A8578' },
];

export const DEFAULT_NOTE_COLOR = NOTE_COLORS[0];

export function getNoteTheme(backgroundColor) {
  if (!backgroundColor) return DEFAULT_NOTE_COLOR;
  const upper = String(backgroundColor).trim().toUpperCase();
  return (
    NOTE_COLORS.find((c) => c.bg.toUpperCase() === upper || c.dot.toUpperCase() === upper) ||
    DEFAULT_NOTE_COLOR
  );
}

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
  { label: 'XL', value: '23px' },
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

/**
 * Only allow safe http or https links when opening original webpages.
 */
export function getSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function formatShortDate(isoDate) {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
