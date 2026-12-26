import styles from './styles.css?inline';

// Prevent double injection if the script runs more than once in a frame.
if (!window.__stickydotLoaded) {
  window.__stickydotLoaded = true;
  initStickyDot();
}

function initStickyDot() {
  const DOT_SIZE = 14;
  const NOTE_WIDTH = 260;
  const NOTE_MIN_HEIGHT = 190;
  const DEFAULT_COLOR = '#f59e0b';
  const VIEWPORT_PADDING = 8;

  // Map of clientId -> { data, range, dotEl }
  const notes = new Map();
  let pendingSelection = null; // { range, selectedText }
  let activeNote = null; // { clientId, range, selectedText, isNew, cardEl, textareaEl, statusEl }
  let rafId = null;

  // Create a zero-size fixed host outside normal page flow so layout never shifts.
  const host = document.createElement('div');
  host.id = 'stickydot-root';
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

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  // Return the last visible client rect for the range so the dot sits right
  // beside the end of the selected text, including multi-line selections.
  function getAnchorRect(range) {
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

    const left = clamp(
      rect.right + 4,
      0,
      window.innerWidth - DOT_SIZE
    );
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
    for (const entry of notes.values()) {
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
          text: entry.data.text,
          isNew: false,
        });
      }
    });
    layer.appendChild(dot);
    return dot;
  }

  function openNoteCard({ clientId, range, selectedText, text, isNew }) {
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

      const existingEntry = notes.get(clientId);
      const noteData = {
        clientId,
        url: window.location.href,
        selectedText,
        text: noteText,
        color: existingEntry?.data?.color || DEFAULT_COLOR,
        createdAt: existingEntry?.data?.createdAt || new Date().toISOString(),
      };

      try {
        const response = await sendToBackground({
          type: 'SAVE_NOTE',
          note: noteData,
        });

        if (!response || !response.ok) {
          throw new Error(response?.error || 'Could not save note.');
        }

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
          notes.set(clientId, entry);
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
      const existingEntry = notes.get(clientId);
      if (!existingEntry) {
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
        existingEntry.dotEl.remove();
        notes.delete(clientId);
        closeActiveNote();
      } catch (err) {
        status.textContent = err.message || 'Failed to delete note.';
        deleteBtn.disabled = false;
      }
    });
  }

  addBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (!pendingSelection) return;

    openNoteCard({
      clientId: generateClientId(),
      range: pendingSelection.range.cloneRange(),
      selectedText: pendingSelection.selectedText,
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

    const selectedText = selection.toString().trim();
    if (!selectedText) {
      hideAddButton();
      return;
    }

    const range = selection.getRangeAt(0).cloneRange();
    if (!getAnchorRect(range)) {
      hideAddButton();
      return;
    }

    pendingSelection = { range, selectedText };
    positionAddButton();
  }

  document.addEventListener('mouseup', (event) => {
    if (isInsideExtensionUI(event)) return;
    // Wait one tick so the browser updates the selection after clicking/dragging.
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
}
