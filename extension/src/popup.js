import popupStyles from './popup.css?inline';
import { normalizeUrl } from './url.js';
import { extractPlainTextFromDoc } from './docUtils.js';
import { hasDrawingStrokes } from './drawing.js';
import { getNoteTheme } from './constants.js';
import { createLucideIcon } from './icons.js';

const styleEl = document.createElement('style');
styleEl.textContent = popupStyles;
document.head.appendChild(styleEl);

const summaryEl = document.getElementById('summary');
const contentEl = document.getElementById('content');

function sendToBackground(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function sendToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function showMessage(text) {
  contentEl.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'popup-message';
  p.textContent = text;
  contentEl.appendChild(p);
}

function renderUnfoundNotes(tabId, unfoundNotes, totalCount) {
  summaryEl.textContent =
    totalCount === 1 ? '1 note' : `${totalCount} notes`;

  contentEl.innerHTML = '';

  if (totalCount === 0) {
    showMessage('Select text on this page to add a sticky note.');
    return;
  }

  if (unfoundNotes.length === 0) {
    showMessage('All notes for this page are shown as dots.');
    return;
  }

  const label = document.createElement('h2');
  label.className = 'section-label';
  label.textContent = `Text not found (${unfoundNotes.length})`;
  contentEl.appendChild(label);

  const list = document.createElement('div');
  list.className = 'note-list';

  for (const note of unfoundNotes) {
    const theme = getNoteTheme(note.backgroundColor || note.color);
    const item = document.createElement('div');
    item.className = 'note-item';
    item.style.background = theme.bg;

    const top = document.createElement('div');
    top.className = 'note-item-top';

    const badge = document.createElement('span');
    badge.className = 'badge';
    const badgeDot = document.createElement('span');
    badgeDot.className = 'badge-dot';
    badgeDot.style.background = theme.dot;
    const badgeText = document.createElement('span');
    badgeText.textContent = 'Text not found';
    badge.append(badgeDot, badgeText);

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'delete-btn';
    deleteBtn.title = 'Delete note';
    deleteBtn.setAttribute('aria-label', 'Delete note');
    deleteBtn.appendChild(createLucideIcon('trash', 15));
    deleteBtn.addEventListener('click', async () => {
      deleteBtn.disabled = true;
      const result = await sendToBackground({
        type: 'DELETE_NOTE',
        clientId: note.clientId,
      });
      if (!result || !result.ok) {
        deleteBtn.disabled = false;
        return;
      }
      try {
        await sendToTab(tabId, {
          type: 'NOTE_DELETED',
          clientId: note.clientId,
        });
      } catch {
        // Content script may not be active on this tab anymore.
      }
      item.remove();
      const remaining = list.children.length;
      const newTotal = Math.max(0, totalCount - 1);
      totalCount = newTotal;
      summaryEl.textContent =
        newTotal === 1 ? '1 note' : `${newTotal} notes`;
      if (remaining === 0) {
        renderUnfoundNotes(tabId, [], newTotal);
      } else {
        label.textContent = `Text not found (${remaining})`;
      }
    });

    top.append(badge, deleteBtn);

    const quote = document.createElement('p');
    quote.className = 'note-quote';
    quote.textContent = note.selectedText ? `"${note.selectedText}"` : '(no selected text)';

    const text = document.createElement('p');
    text.className = 'note-text';
    const preview =
      note.plainText ||
      extractPlainTextFromDoc(note.content) ||
      note.text ||
      (hasDrawingStrokes(note.drawing) ? 'Drawing note' : '');
    text.textContent = preview;

    item.append(top, quote, text);
    list.appendChild(item);
  }

  contentEl.appendChild(list);
}

async function initPopup() {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });

    if (!tab || !tab.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
      summaryEl.textContent = '';
      showMessage("StickyDot doesn't run on this page.");
      return;
    }

    const pageUrl = normalizeUrl(tab.url);
    const notesResponse = await sendToBackground({
      type: 'GET_NOTES',
      url: pageUrl,
    });

    if (!notesResponse || !notesResponse.ok) {
      summaryEl.textContent = 'Error';
      showMessage(notesResponse?.error || 'Could not load notes.');
      return;
    }

    const pageNotes = Array.isArray(notesResponse.notes)
      ? notesResponse.notes
      : [];

    let unfoundIds = new Set();
    try {
      const tabStatus = await sendToTab(tab.id, { type: 'GET_TAB_STATUS' });
      if (tabStatus && tabStatus.ok && Array.isArray(tabStatus.unfoundClientIds)) {
        unfoundIds = new Set(tabStatus.unfoundClientIds);
      }
    } catch {
      summaryEl.textContent =
        pageNotes.length === 1 ? '1 note' : `${pageNotes.length} notes`;
      showMessage(
        pageNotes.length > 0
          ? 'Reload this page so StickyDot can restore your dots.'
          : 'Reload this page to use StickyDot here.'
      );
      return;
    }

    const unfoundNotes = pageNotes.filter((note) =>
      unfoundIds.has(note.clientId)
    );
    renderUnfoundNotes(tab.id, unfoundNotes, pageNotes.length);
  } catch (err) {
    summaryEl.textContent = 'Error';
    showMessage(err.message || 'Something went wrong.');
  }
}

initPopup();
