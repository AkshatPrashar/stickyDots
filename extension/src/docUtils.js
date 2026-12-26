// Pure TipTap JSON helpers safe to import in Node unit tests and popup.js
// without pulling in the full browser TipTap editor bundle.

export function createEmptyDoc() {
  return {
    type: 'doc',
    content: [{ type: 'paragraph' }],
  };
}

export function textToTipTapDoc(text) {
  const clean = String(text || '');
  if (!clean.trim()) {
    return createEmptyDoc();
  }

  const lines = clean.split(/\r?\n/);
  return {
    type: 'doc',
    content: lines.map((line) =>
      line.length > 0
        ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
        : { type: 'paragraph' }
    ),
  };
}

export function ensureTipTapDoc(note) {
  if (note?.content && typeof note.content === 'object' && note.content.type === 'doc') {
    return note.content;
  }
  return textToTipTapDoc(note?.text || '');
}

export function extractPlainTextFromDoc(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text' && typeof node.text === 'string') {
    return node.text;
  }
  if (!Array.isArray(node.content)) return '';

  const parts = node.content.map((child) => extractPlainTextFromDoc(child));
  const isBlock =
    node.type === 'doc' ||
    node.type === 'bulletList' ||
    node.type === 'orderedList' ||
    node.type === 'taskList';

  return isBlock ? parts.filter(Boolean).join('\n') : parts.join('');
}

export function isDocEmpty(doc) {
  return extractPlainTextFromDoc(doc).trim().length === 0;
}
