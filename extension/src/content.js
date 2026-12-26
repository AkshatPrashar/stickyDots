import styles from './styles.css?inline';
import { normalizeUrl } from './url.js';
import { extractSelectionContext, findRangeForNote } from './anchor.js';

// Prevent double injection if the script runs more than once in a frame.
if (!window.__stickydotLoaded) {
  window.__stickydotLoaded = true;
  initStickyDot();
}

function initStickyDot() {
  const HOST_ID = 'stickydot-root';
  const DOT_SIZE = 14;
  const NOTE_WIDTH = 260;
  const NOTE_MIN_HEIGHT = 190;
  const DEFAULT_COLOR = '#f59e0b';
  const VIEWPORT_PADDING = 8;
  const OBSERVER_DEBOUNCE_MS = 300;
  const URL_CHECK_INTERVAL_MS = 500;

  // All notes saved for the current normalized URL (never auto-deleted).
  const savedNotes = new Map(); // clientId -> noteData
  // Notes currently anchored to a live DOM Range with a visible dot.
  const renderedNotes = new Map(); // clientId -> { data, range, dotEl }
  // Notes belonging to this URL whose text couldn't be found yet.
  const unfoundClientIds = new Set();

  let currentNormalizedUrl = normalizeUrl(window.location.href);
  let loadToken = 0;
  let pendingSelection = null; // { range, selectedText, prefix, suffix }
  let activeNote = null; // { clientId, range, selectedText, prefix, suffix, isNew, cardEl, textareaEl, statusEl }
  let rafId = null;
  let observerTimer = null;

  // Create a zero-size fixed host outside normal page flow so layout never shifts.
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText =
    'position:fixed;top:0;left:0;width:0;height:0;overflow:visible;z-index:2147483647;pointer-events:none;';

  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = styles;
  shadow.appendChild(styleEl);

  const layer = document.createElement('div');
  layer.className = 'sd-layer';
  shadow.appendChild(layer);

  // Small floating "Add note" button shown when the user selects text.
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'sd-add-btn';
  addBtn.textContent = 'Add note';
  addBtn.style.display = 'none';
  layer.appendChild(addBtn);

  document.documentElement.appendChild(host);

  function generateClientId() {
    if (crypto.randomUUID) {
      return crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  // Content scripts must never touch chrome.storage directly.
  // All persistence goes through the background service worker.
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

  function isInsideExtensionUI(event) {
    return event.composedPath().includes(host);
  }

  function isNodeInExtension(node) {
    return node === host || host.contains(node) || shadow.contains(node);
  }

  function isMutationFromExtension(mutation) {
    if (isNodeInExtension(mutation.target)) {
      return true;
    }
    if (mutation.type === 'childList') {
      const changed = [...mutation.addedNodes, ...mutation.removedNodes];
      if (changed.length > 0 && changed.every(isNodeInExtension)) {
        return true;
      }
    }
    return false;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  // Return the last visible client rect for the range so the dot sits right
  // beside the end of the selected text, including multi-line selections.
  function getAnchorRect(range) {
    try {
      const rects = Array.from(range.getClientRects()).filter(
        (r) => r.width > 0 && r.height > 0
      );
      if (rects.length > 0) {
        return rects[rects.length - 1];
      }
      const fallback = range.getBoundingClientRect();
      if (fallback.width > 0 || fallback.height > 0) {
        return fallback;
      }
    } catch {
      return null;
    }
    return null;
  }

  function isRectInViewport(rect) {
    return (
      rect.bottom >= 0 &&
      rect.top <= window.innerHeight &&
      rect.right >= 0 &&
      rect.left <= window.innerWidth
    );
  }

  function positionAddButton() {
    if (!pendingSelection) {
      addBtn.style.display = 'none';
      return;
    }

    const rect = getAnchorRect(pendingSelection.range);
    if (!rect || !isRectInViewport(rect)) {
      addBtn.style.display = 'none';
      return;
    }

    addBtn.style.display = 'block';
    const btnWidth = addBtn.offsetWidth || 72;
    const btnHeight = addBtn.offsetHeight || 26;

    const left = clamp(
      rect.right + 6,
      VIEWPORT_PADDING,
      window.innerWidth - btnWidth - VIEWPORT_PADDING
    );
    const preferredTop = rect.top - btnHeight - 6;
    const top =
      preferredTop >= VIEWPORT_PADDING
        ? preferredTop
        : clamp(
            rect.bottom + 6,
            VIEWPORT_PADDING,
            window.innerHeight - btnHeight - VIEWPORT_PADDING
          );

    addBtn.style.left = `${Math.round(left)}px`;
    addBtn.style.top = `${Math.round(top)}px`;
  }

  function positionDot(entry) {
    const rect = getAnchorRect(entry.range);
    if (!rect || !isRectInViewport(rect)) {
      entry.dotEl.style.display = 'none';
      return null;
    }

    const left = clamp(rect.right + 4, 0, window.innerWidth - DOT_SIZE);
    const top = rect.top + (rect.height - DOT_SIZE) / 2;

    entry.dotEl.style.display = 'block';
    entry.dotEl.style.left = `${Math.round(left)}px`;
    entry.dotEl.style.top = `${Math.round(top)}px`;
    return { left, top };
  }

  function positionActiveNote() {
    if (!activeNote) return;

    const rect = getAnchorRect(activeNote.range);
    if (!rect) return;

    const cardHeight = activeNote.cardEl.offsetHeight || NOTE_MIN_HEIGHT;
    const left = clamp(
      rect.right + 16,
      VIEWPORT_PADDING,
      window.innerWidth - NOTE_WIDTH - VIEWPORT_PADDING
    );
    const top = clamp(
      rect.top - 8,
      VIEWPORT_PADDING,
      window.innerHeight - cardHeight - VIEWPORT_PADDING
    );

    activeNote.cardEl.style.left = `${Math.round(left)}px`;
    activeNote.cardEl.style.top = `${Math.round(top)}px`;
  }

  function repositionAll() {
    rafId = null;
    positionAddButton();
    for (const entry of renderedNotes.values()) {
      positionDot(entry);
    }
    positionActiveNote();
  }

  function scheduleReposition() {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(repositionAll);
  }

  function hideAddButton() {
    pendingSelection = null;
    addBtn.style.display = 'none';
  }

  function closeActiveNote() {
    if (!activeNote) return;
    activeNote.cardEl.remove();
    activeNote = null;
  }

  function clearRenderedDots() {
    for (const entry of renderedNotes.values()) {
      entry.dotEl.remove();
    }
    renderedNotes.clear();
  }

  function createDotElement(entry) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'sd-dot';
    dot.style.background = entry.data.color || DEFAULT_COLOR;
    dot.title = 'Open sticky note';
    dot.addEventListener('click', (event) => {
      event.stopPropagation();
      if (activeNote && activeNote.clientId === entry.data.clientId) {
        closeActiveNote();
      } else {
        openNoteCard({
          clientId: entry.data.clientId,
          range: entry.range,
          selectedText: entry.data.selectedText,
          prefix: entry.data.prefix || '',
          suffix: entry.data.suffix || '',
          text: entry.data.text,
          isNew: false,
        });
      }
    });
    layer.appendChild(dot);
    return dot;
  }

  function openNoteCard({
    clientId,
    range,
    selectedText,
    prefix,
    suffix,
    text,
    isNew,
  }) {
    closeActiveNote();
    hideAddButton();

    const card = document.createElement('div');
    card.className = 'sd-note';

    const header = document.createElement('div');
    header.className = 'sd-note-header';

    const title = document.createElement('span');
    title.className = 'sd-note-title';
    title.textContent = 'StickyDot';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'sd-close-btn';
    closeBtn.textContent = '×';
    closeBtn.title = 'Close';

    header.appendChild(title);
    header.appendChild(closeBtn);

    const textarea = document.createElement('textarea');
    textarea.className = 'sd-textarea';
    textarea.placeholder = 'Write your note...';
    textarea.value = text || '';

    const status = document.createElement('div');
    status.className = 'sd-status';

    const footer = document.createElement('div');
    footer.className = 'sd-note-footer';

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'sd-btn sd-btn-delete';
    deleteBtn.textContent = 'Delete';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'sd-btn sd-btn-save';
    saveBtn.textContent = 'Save';

    footer.appendChild(deleteBtn);
    footer.appendChild(saveBtn);

    card.appendChild(header);
    card.appendChild(textarea);
    card.appendChild(status);
    card.appendChild(footer);
    layer.appendChild(card);

    activeNote = {
      clientId,
      range,
      selectedText,
      prefix,
      suffix,
      isNew,
      cardEl: card,
      textareaEl: textarea,
      statusEl: status,
    };

    positionActiveNote();
    textarea.focus();

    closeBtn.addEventListener('click', () => {
      closeActiveNote();
    });

    saveBtn.addEventListener('click', async () => {
      const noteText = textarea.value.trim();
      if (!noteText) {
        status.textContent = 'Please write something before saving.';
        textarea.focus();
        return;
      }

      status.textContent = '';
      saveBtn.disabled = true;

      const existingData = savedNotes.get(clientId);
      const noteData = {
        clientId,
        url: normalizeUrl(window.location.href),
        pageTitle: document.title || existingData?.pageTitle || '',
        selectedText,
        prefix: prefix ?? existingData?.prefix ?? '',
        suffix: suffix ?? existingData?.suffix ?? '',
        text: noteText,
        color: existingData?.color || DEFAULT_COLOR,
        createdAt: existingData?.createdAt || new Date().toISOString(),
      };

      try {
        const response = await sendToBackground({
          type: 'SAVE_NOTE',
          note: noteData,
        });

        if (!response || !response.ok) {
          throw new Error(response?.error || 'Could not save note.');
        }

        savedNotes.set(clientId, response.note);
        unfoundClientIds.delete(clientId);

        const existingEntry = renderedNotes.get(clientId);
        if (existingEntry) {
          existingEntry.data = response.note;
          positionDot(existingEntry);
        } else {
          const entry = {
            data: response.note,
            range: range.cloneRange(),
            dotEl: null,
          };
          entry.dotEl = createDotElement(entry);
          renderedNotes.set(clientId, entry);
          positionDot(entry);
        }

        const selection = window.getSelection();
        if (selection) {
          selection.removeAllRanges();
        }
        closeActiveNote();
      } catch (err) {
        status.textContent = err.message || 'Failed to save note.';
        saveBtn.disabled = false;
      }
    });

    deleteBtn.addEventListener('click', async () => {
      if (!savedNotes.has(clientId)) {
        closeActiveNote();
        return;
      }

      deleteBtn.disabled = true;
      try {
        const response = await sendToBackground({
          type: 'DELETE_NOTE',
          clientId,
        });
        if (!response || !response.ok) {
          throw new Error(response?.error || 'Could not delete note.');
        }
        removeLocalNote(clientId);
        closeActiveNote();
      } catch (err) {
        status.textContent = err.message || 'Failed to delete note.';
        deleteBtn.disabled = false;
      }
    });
  }

  function removeLocalNote(clientId) {
    savedNotes.delete(clientId);
    unfoundClientIds.delete(clientId);
    const entry = renderedNotes.get(clientId);
    if (entry) {
      entry.dotEl.remove();
      renderedNotes.delete(clientId);
    }
  }

  function isEntryStillAnchored(entry) {
    if (!entry.range || !entry.range.startContainer.isConnected) {
      return false;
    }
    return getAnchorRect(entry.range) !== null;
  }

  // Try to locate each saved note for the current page.
  // Never delete a note if its text can't be found — mark it in unfoundClientIds.
  function restoreNotes() {
    if (!document.body) return;

    for (const [clientId, note] of savedNotes.entries()) {
      const existing = renderedNotes.get(clientId);
      if (existing && isEntryStillAnchored(existing)) {
        existing.data = note;
        positionDot(existing);
        unfoundClientIds.delete(clientId);
        continue;
      }

      if (existing) {
        existing.dotEl.remove();
        renderedNotes.delete(clientId);
      }

      const range = findRangeForNote(note, document.body);
      if (range) {
        const entry = {
          data: note,
          range,
          dotEl: null,
        };
        entry.dotEl = createDotElement(entry);
        renderedNotes.set(clientId, entry);
        unfoundClientIds.delete(clientId);
        positionDot(entry);

        // Keep an open note card attached to the refreshed DOM range.
        if (activeNote && activeNote.clientId === clientId) {
          activeNote.range = range;
          positionActiveNote();
        }
      } else {
        unfoundClientIds.add(clientId);
      }
    }
  }

  async function loadNotesForCurrentPage() {
    const token = ++loadToken;
    currentNormalizedUrl = normalizeUrl(window.location.href);

    closeActiveNote();
    hideAddButton();
    clearRenderedDots();
    savedNotes.clear();
    unfoundClientIds.clear();

    try {
      const response = await sendToBackground({
        type: 'GET_NOTES',
        url: currentNormalizedUrl,
      });

      // Ignore stale responses if the SPA navigated again while loading.
      if (token !== loadToken) return;
      if (!response || !response.ok || !Array.isArray(response.notes)) return;

      for (const note of response.notes) {
        savedNotes.set(note.clientId, note);
      }

      restoreNotes();
    } catch (err) {
      console.error('[StickyDot] Failed to load notes:', err);
    }
  }

  function hasDetachedRenderedNote() {
    for (const entry of renderedNotes.values()) {
      if (!isEntryStillAnchored(entry)) {
        return true;
      }
    }
    return false;
  }

  function scheduleRestore() {
    if (observerTimer !== null) {
      window.clearTimeout(observerTimer);
    }
    observerTimer = window.setTimeout(() => {
      observerTimer = null;
      restoreNotes();
    }, OBSERVER_DEBOUNCE_MS);
  }

  function checkUrlChange() {
    const nextUrl = normalizeUrl(window.location.href);
    if (nextUrl !== currentNormalizedUrl) {
      loadNotesForCurrentPage();
      return true;
    }
    return false;
  }

  addBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pendingSelection) return;

    openNoteCard({
      clientId: generateClientId(),
      range: pendingSelection.range.cloneRange(),
      selectedText: pendingSelection.selectedText,
      prefix: pendingSelection.prefix,
      suffix: pendingSelection.suffix,
      text: '',
      isNew: true,
    });
  });

  function checkSelection() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      hideAddButton();
      return;
    }

    const rawRange = selection.getRangeAt(0);
    if (isNodeInExtension(rawRange.startContainer)) {
      hideAddButton();
      return;
    }

    const range = rawRange.cloneRange();
    if (!getAnchorRect(range)) {
      hideAddButton();
      return;
    }

    const { selectedText, prefix, suffix } = extractSelectionContext(
      range,
      document.body
    );
    if (!selectedText) {
      hideAddButton();
      return;
    }

    pendingSelection = { range, selectedText, prefix, suffix };
    positionAddButton();
  }

  document.addEventListener('mouseup', (event) => {
    if (isInsideExtensionUI(event)) return;
    window.setTimeout(checkSelection, 0);
  });

  document.addEventListener('keyup', (event) => {
    if (isInsideExtensionUI(event)) return;
    checkSelection();
  });

  // Track both window scroll and inner scrollable containers (capture: true).
  window.addEventListener('scroll', scheduleReposition, {
    capture: true,
    passive: true,
  });
  window.addEventListener('resize', scheduleReposition, { passive: true });

  // Catch browser back/forward and hash route changes in SPAs.
  window.addEventListener('popstate', checkUrlChange);
  window.addEventListener('hashchange', checkUrlChange);

  // Content scripts run in an isolated world, so polling location.href catches
  // history.pushState / replaceState calls made by the website's own JS.
  window.setInterval(checkUrlChange, URL_CHECK_INTERVAL_MS);

  // Watch for content that loads later (AJAX, React/Vue hydration, etc.)
  // while ignoring any DOM changes made by our own Shadow DOM extension UI.
  if (document.body) {
    const observer = new MutationObserver((mutations) => {
      let sawExternalChange = false;
      for (const mutation of mutations) {
        if (!isMutationFromExtension(mutation)) {
          sawExternalChange = true;
          break;
        }
      }
      if (!sawExternalChange) return;

      if (checkUrlChange()) return;

      if (unfoundClientIds.size > 0 || hasDetachedRenderedNote()) {
        scheduleRestore();
      } else if (renderedNotes.size > 0) {
        // Layout shifts from late-loaded images/ads can move anchored text.
        scheduleReposition();
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  // Allow the extension popup to query which notes couldn't be found on this page.
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'GET_TAB_STATUS') {
      checkUrlChange();
      sendResponse({
        ok: true,
        url: currentNormalizedUrl,
        totalCount: savedNotes.size,
        foundCount: renderedNotes.size,
        unfoundClientIds: Array.from(unfoundClientIds),
      });
      return false;
    }

    if (message.type === 'NOTE_DELETED' && message.clientId) {
      removeLocalNote(message.clientId);
      if (activeNote && activeNote.clientId === message.clientId) {
        closeActiveNote();
      }
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  // Restore notes as soon as the page loads.
  loadNotesForCurrentPage();
}
