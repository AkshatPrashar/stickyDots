import { normalizeUrl } from './url.js';
import { normalizeDrawing } from './drawing.js';
import { extractPlainTextFromDoc } from './docUtils.js';

const NOTES_KEY = 'stickydot_notes';

// Lock chrome.storage.local so only trusted extension contexts (background/popup)
// can read or write it. Content scripts cannot access chrome.storage directly.
async function restrictStorageAccess() {
  if (chrome.storage?.local?.setAccessLevel) {
    await chrome.storage.local.setAccessLevel({
      accessLevel: 'TRUSTED_CONTEXTS',
    });
  }
}

restrictStorageAccess();
chrome.runtime.onInstalled.addListener(restrictStorageAccess);
chrome.runtime.onStartup.addListener(restrictStorageAccess);

async function readNotes() {
  const result = await chrome.storage.local.get(NOTES_KEY);
  return Array.isArray(result[NOTES_KEY]) ? result[NOTES_KEY] : [];
}

async function writeNotes(notes) {
  await chrome.storage.local.set({ [NOTES_KEY]: notes });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  handleMessage(message)
    .then(sendResponse)
    .catch((err) => {
      console.error('[StickyDot background]', err);
      sendResponse({ ok: false, error: err.message || 'Storage error' });
    });

  // Return true so Chrome keeps sendResponse open for the async result.
  return true;
});

async function handleMessage(message) {
  if (message.type === 'GET_NOTES') {
    const notes = await readNotes();
    if (!message.url) {
      return { ok: true, notes };
    }

    const targetUrl = normalizeUrl(message.url);
    // Normalize stored URLs too so notes saved in Step 2 still match.
    const filtered = notes.filter(
      (note) => normalizeUrl(note.url) === targetUrl
    );
    return { ok: true, notes: filtered };
  }

  if (message.type === 'SAVE_NOTE') {
    const incoming = message.note;
    if (!incoming || !incoming.clientId) {
      return { ok: false, error: 'Note must include a clientId' };
    }

    const notes = await readNotes();
    const existingIndex = notes.findIndex(
      (item) => item.clientId === incoming.clientId
    );
    const existing = existingIndex >= 0 ? notes[existingIndex] : null;

    const now = new Date().toISOString();
    const content =
      incoming.content && typeof incoming.content === 'object'
        ? incoming.content
        : existing?.content || null;
    const plainText = content
      ? extractPlainTextFromDoc(content)
      : incoming.plainText ?? incoming.text ?? existing?.plainText ?? existing?.text ?? '';
    const drawing = normalizeDrawing(
      incoming.drawing !== undefined ? incoming.drawing : existing?.drawing
    );

    const savedNote = {
      ...(existing || {}),
      ...incoming,
      url: normalizeUrl(incoming.url || existing?.url || ''),
      pageTitle: incoming.pageTitle ?? existing?.pageTitle ?? '',
      selectedText: incoming.selectedText ?? existing?.selectedText ?? '',
      prefix: incoming.prefix ?? existing?.prefix ?? '',
      suffix: incoming.suffix ?? existing?.suffix ?? '',
      content,
      plainText,
      text: plainText,
      drawing,
      backgroundColor:
        incoming.backgroundColor || existing?.backgroundColor || '#FFF3B8',
      color: incoming.color || existing?.color || '#E0B020',
      position: incoming.position !== undefined ? incoming.position : existing?.position || null,
      size: incoming.size || existing?.size || null,
      createdAt: existing?.createdAt || incoming.createdAt || now,
      updatedAt: now,
    };

    if (existingIndex >= 0) {
      notes[existingIndex] = savedNote;
    } else {
      notes.push(savedNote);
    }

    await writeNotes(notes);
    return { ok: true, note: savedNote };
  }

  if (message.type === 'DELETE_NOTE') {
    if (!message.clientId) {
      return { ok: false, error: 'clientId is required' };
    }

    const notes = await readNotes();
    const remaining = notes.filter(
      (item) => item.clientId !== message.clientId
    );
    await writeNotes(remaining);
    return { ok: true };
  }

  return { ok: false, error: `Unknown message type: ${message.type}` };
}
