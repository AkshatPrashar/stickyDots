import styles from './styles.css?inline';
import { normalizeUrl } from './url.js';
import { extractSelectionContext, findRangeForNote } from './anchor.js';
import { DEFAULT_NOTE_COLOR, DEFAULT_NOTE_SIZE, getNoteTheme } from './constants.js';
import { createNoteCard } from './noteUI.js';
import { createLucideIcon } from './icons.js';

// Prevent double injection if the script runs more than once in a frame.
if (!window.__stickydotLoaded) {
  window.__stickydotLoaded = true;
  initStickyDot();
}

function initStickyDot() {
  const HOST_ID = 'stickydot-root';
  const DOT_HIT_SIZE = 24;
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
  let siteEnabled = true;
  let pendingSelection = null; // { range, selectedText, prefix, suffix }
  let activeNote = null; // { clientId, range, ui }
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

  // Warm paper "Add note" button shown when the user selects text.
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'sd-add-btn';
  addBtn.setAttribute('aria-label', 'Add note to selected text');
  addBtn.appendChild(createLucideIcon('plus', 14));
  const addLabel = document.createElement('span');
  addLabel.textContent = 'Add note';
  addBtn.appendChild(addLabel);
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

  function computeDefaultNotePosition(range) {
    const rect = getAnchorRect(range);
    if (!rect) return { x: VIEWPORT_PADDING + 16, y: VIEWPORT_PADDING + 16 };
    return {
      x: clamp(
        rect.right + 16,
        VIEWPORT_PADDING,
        window.innerWidth - DEFAULT_NOTE_SIZE.width - VIEWPORT_PADDING
      ),
      y: clamp(
        rect.top - 8,
        VIEWPORT_PADDING,
        window.innerHeight - DEFAULT_NOTE_SIZE.height - VIEWPORT_PADDING
      ),
    };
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
      rect.right + 4,
      VIEWPORT_PADDING,
      window.innerWidth - btnWidth - VIEWPORT_PADDING
    );
    const belowTop = rect.bottom + 8;
    const top =
      belowTop + btnHeight <= window.innerHeight - VIEWPORT_PADDING
        ? belowTop
        : clamp(
            rect.top - btnHeight - 8,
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

    const left = clamp(rect.right - 6, 0, window.innerWidth - DOT_HIT_SIZE);
    const top = clamp(rect.top - 10, 0, window.innerHeight - DOT_HIT_SIZE);

    entry.dotEl.style.display = 'flex';
    entry.dotEl.style.left = `${Math.round(left)}px`;
    entry.dotEl.style.top = `${Math.round(top)}px`;
    return { left, top };
  }

  function repositionAll() {
    rafId = null;
    positionAddButton();
    for (const entry of renderedNotes.values()) {
      positionDot(entry);
    }
    if (activeNote) {
      activeNote.ui.updateAnchorPosition(computeDefaultNotePosition(activeNote.range));
    }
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
    activeNote.ui.destroy();
    activeNote = null;
  }

  function clearRenderedDots() {
    for (const entry of renderedNotes.values()) {
      entry.dotEl.remove();
    }
    renderedNotes.clear();
  }

  function getDotColor(noteData) {
    return getNoteTheme(noteData.backgroundColor || noteData.color || DEFAULT_NOTE_COLOR.bg).dot;
  }

  function getDotCenter(range) {
    const rect = getAnchorRect(range);
    if (!rect) return null;
    return {
      x: rect.right - 6 + DOT_HIT_SIZE / 2,
      y: rect.top - 10 + DOT_HIT_SIZE / 2,
    };
  }

  function createDotElement(entry) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'sd-dot';
    dot.style.setProperty('--sd-dot-color', getDotColor(entry.data));
    dot.title = 'Open sticky note';
    dot.setAttribute('aria-label', 'Open sticky note');

    const visual = document.createElement('span');
    visual.className = 'sd-dot-visual';
    dot.appendChild(visual);

    dot.addEventListener('click', (event) => {
      event.stopPropagation();
      if (activeNote && activeNote.clientId === entry.data.clientId) {
        closeActiveNote();
      } else {
        openNoteCard({
          note: { ...entry.data, isPersisted: true },
          range: entry.range,
        });
      }
    });
    layer.appendChild(dot);
    return dot;
  }

  function openNoteCard({ note, range }) {
    closeActiveNote();
    hideAddButton();

    const clientId = note.clientId;
    const defaultPosition = computeDefaultNotePosition(range);
    const dotOrigin = getDotCenter(range);

    const ui = createNoteCard({
      note,
      defaultPosition,
      dotOrigin,
      onColorPreview(dotColor) {
        const entry = renderedNotes.get(clientId);
        if (entry) {
          entry.dotEl.style.setProperty('--sd-dot-color', dotColor);
        }
      },
      async onSave(payload, { closeAfter }) {
        const existingData = savedNotes.get(clientId);
        const noteData = {
          clientId,
          url: normalizeUrl(window.location.href),
          pageTitle: document.title || existingData?.pageTitle || note.pageTitle || '',
          selectedText: note.selectedText,
          prefix: note.prefix ?? existingData?.prefix ?? '',
          suffix: note.suffix ?? existingData?.suffix ?? '',
          content: payload.content,
          plainText: payload.plainText,
          text: payload.text,
          drawing: payload.drawing,
          backgroundColor: payload.backgroundColor,
          color: payload.color,
          position: payload.position,
          size: payload.size,
          createdAt: existingData?.createdAt || note.createdAt || new Date().toISOString(),
        };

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
          existingEntry.dotEl.style.setProperty('--sd-dot-color', getDotColor(response.note));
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

        if (closeAfter) {
          const selection = window.getSelection();
          if (selection) {
            selection.removeAllRanges();
          }
          closeActiveNote();
        }

        return {
          note: response.note,
          offline: Boolean(response.offline),
          authExpired: Boolean(response.authExpired),
          syncError: response.note?.syncError || null,
        };
      },
      async onDelete() {
        if (!savedNotes.has(clientId)) {
          closeActiveNote();
          return;
        }

        const response = await sendToBackground({
          type: 'DELETE_NOTE',
          clientId,
        });
        if (!response || !response.ok) {
          throw new Error(response?.error || 'Could not delete note.');
        }
        removeLocalNote(clientId);
        closeActiveNote();
      },
      onClose() {
        closeActiveNote();
      },
    });

    layer.appendChild(ui.cardEl);

    activeNote = {
      clientId,
      range,
      ui,
    };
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

  function restoreNotes() {
    if (!document.body) return;

    for (const [clientId, note] of savedNotes.entries()) {
      const existing = renderedNotes.get(clientId);
      if (existing && isEntryStillAnchored(existing)) {
        existing.data = note;
        existing.dotEl.style.setProperty('--sd-dot-color', getDotColor(note));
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

        if (activeNote && activeNote.clientId === clientId) {
          activeNote.range = range;
          activeNote.ui.updateAnchorPosition(computeDefaultNotePosition(range));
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
      const siteState = await sendToBackground({
        type: 'GET_SITE_ENABLED',
        url: window.location.href,
      });
      if (token !== loadToken) return;
      siteEnabled = siteState?.enabled !== false;
      if (!siteEnabled) return;

      const response = await sendToBackground({
        type: 'GET_NOTES',
        url: currentNormalizedUrl,
      });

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
    if (!siteEnabled) return;
    if (observerTimer !== null) {
      window.clearTimeout(observerTimer);
    }
    observerTimer = window.setTimeout(() => {
      observerTimer = null;
      if (siteEnabled) restoreNotes();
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
    if (!siteEnabled || !pendingSelection) return;

    openNoteCard({
      note: {
        clientId: generateClientId(),
        selectedText: pendingSelection.selectedText,
        prefix: pendingSelection.prefix,
        suffix: pendingSelection.suffix,
        backgroundColor: DEFAULT_NOTE_COLOR.bg,
        color: DEFAULT_NOTE_COLOR.dot,
        isPersisted: false,
      },
      range: pendingSelection.range.cloneRange(),
    });
  });

  function checkSelection() {
    if (!siteEnabled) {
      hideAddButton();
      return;
    }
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

  window.addEventListener('scroll', scheduleReposition, {
    capture: true,
    passive: true,
  });
  window.addEventListener('resize', scheduleReposition, { passive: true });
  window.addEventListener('popstate', checkUrlChange);
  window.addEventListener('hashchange', checkUrlChange);
  window.setInterval(checkUrlChange, URL_CHECK_INTERVAL_MS);

  if (document.body) {
    const observer = new MutationObserver((mutations) => {
      if (!siteEnabled) return;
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
        scheduleReposition();
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === 'GET_TAB_STATUS') {
      checkUrlChange();
      sendResponse({
        ok: true,
        siteEnabled,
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

    if (message.type === 'NOTES_UPDATED') {
      loadNotesForCurrentPage();
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'SITE_ENABLED_CHANGED') {
      siteEnabled = Boolean(message.enabled);
      if (!siteEnabled) {
        closeActiveNote();
        hideAddButton();
        clearRenderedDots();
        savedNotes.clear();
        unfoundClientIds.clear();
      } else {
        loadNotesForCurrentPage();
      }
      sendResponse({ ok: true });
      return false;
    }

    return false;
  });

  loadNotesForCurrentPage();
}
