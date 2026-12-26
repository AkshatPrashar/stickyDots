// Shared styling constants for StickyDot notes (Step 4 & Step 4B).

export const NOTE_COLORS = [
  { id: 'yellow', label: 'Yellow', bg: '#fef9c3', header: '#fef08a', border: '#eab308', dot: '#eab308', text: '#713f12' },
  { id: 'green', label: 'Green', bg: '#dcfce7', header: '#bbf7d0', border: '#4ade80', dot: '#22c55e', text: '#14532d' },
  { id: 'blue', label: 'Blue', bg: '#dbeafe', header: '#bfdbfe', border: '#60a5fa', dot: '#3b82f6', text: '#1e3a8a' },
  { id: 'orange', label: 'Orange', bg: '#ffedd5', header: '#fed7aa', border: '#fb923c', dot: '#f97316', text: '#7c2d12' },
  { id: 'pink', label: 'Pink', bg: '#fce7f3', header: '#fbcfe8', border: '#f472b6', dot: '#ec4899', text: '#831843' },
  { id: 'slate', label: 'Slate', bg: '#f1f5f9', header: '#e2e8f0', border: '#94a3b8', dot: '#64748b', text: '#1e293b' },
];

export const DEFAULT_NOTE_COLOR = NOTE_COLORS[0];

export function getNoteTheme(backgroundColor) {
  if (!backgroundColor) return DEFAULT_NOTE_COLOR;
  const lower = String(backgroundColor).toLowerCase();
  const match = NOTE_COLORS.find(
    (c) => c.bg.toLowerCase() === lower || c.dot.toLowerCase() === lower
  );
  return match || {
    id: 'custom',
    label: 'Custom',
    bg: backgroundColor,
    header: backgroundColor,
    border: '#9ca3af',
    dot: backgroundColor,
    text: '#1f2937',
  };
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
  { label: 'Small', value: '12px' },
  { label: 'Medium', value: '14px' },
  { label: 'Large', value: '18px' },
  { label: 'XL', value: '22px' },
];

export const DRAW_COLORS = [
  { label: 'Black', value: '#1f2937' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Green', value: '#16a34a' },
  { label: 'Orange', value: '#ea580c' },
  { label: 'Gold', value: '#ca8a04' },
];

export const DRAW_THICKNESSES = [
  { id: 'thin', label: 'Thin', size: 3 },
  { id: 'medium', label: 'Medium', size: 6 },
  { id: 'thick', label: 'Thick', size: 12 },
];

export const DEFAULT_NOTE_SIZE = { width: 320, height: 290 };
export const MIN_NOTE_SIZE = { width: 260, height: 220 };
