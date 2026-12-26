import {
  NOTE_COLORS,
  DEFAULT_NOTE_COLOR,
  getNoteTheme,
  FONTS,
  TEXT_SIZES,
  DRAW_COLORS,
  DRAW_THICKNESSES,
  DEFAULT_NOTE_SIZE,
  MIN_NOTE_SIZE,
} from './constants.js';
import { ensureTipTapDoc, extractPlainTextFromDoc, isDocEmpty } from './docUtils.js';
import { createNoteEditor } from './editor.js';
import {
  normalizeDrawing,
  hasDrawingStrokes,
  createStrokePoint,
  createDrawingHistory,
  strokeToSvgPath,
  getStrokeOpacity,
  getDrawingBounds,
  buildToolCursor,
  renderDrawingToSvg,
} from './drawing.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const AUTOSAVE_DELAY_MS = 350;

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function makeStrokeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `stroke-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function keepFocusOnMouseDown(el) {
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
}

function makeButton(className, label, title) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = label;
  if (title) btn.title = title;
  return btn;
}

export function createNoteCard({
  note,
  defaultPosition,
  onSave,
  onDelete,
  onClose,
  onColorPreview,
}) {
  let theme = getNoteTheme(note.backgroundColor || note.color || DEFAULT_NOTE_COLOR.bg);
  let mode = 'write'; // 'write' | 'draw'
  let drawTool = 'pen'; // 'pen' | 'highlighter' | 'eraser'
  let drawColor = DRAW_COLORS[0].value;
  let drawSize = DRAW_THICKNESSES[1].size; // Medium (6)
  let currentSize = {
    width: Math.max(MIN_NOTE_SIZE.width, Number(note.size?.width) || DEFAULT_NOTE_SIZE.width),
    height: Math.max(MIN_NOTE_SIZE.height, Number(note.size?.height) || DEFAULT_NOTE_SIZE.height),
  };
  let userPosition =
    note.position && Number.isFinite(note.position.x) && Number.isFinite(note.position.y)
      ? { x: note.position.x, y: note.position.y }
      : null;
  let isPersisted = Boolean(note.isPersisted);
  let autosaveTimer = null;
  let activeStroke = null;
  let activePathEl = null;
  let isErasing = false;
  let destroyed = false;

  const history = createDrawingHistory(note.drawing);

  // --- Card root ---
  const card = document.createElement('div');
  card.className = 'sd-note';
  card.style.width = `${currentSize.width}px`;
  card.style.height = `${currentSize.height}px`;

  // Stop typing/clicking inside a note from triggering website shortcuts or selections.
  for (const evtName of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'pointerdown']) {
    card.addEventListener(evtName, (event) => {
      event.stopPropagation();
    });
  }

  // --- Header (drag handle + Write/Draw switch + close) ---
  const header = document.createElement('div');
  header.className = 'sd-note-header';

  const title = document.createElement('span');
  title.className = 'sd-note-title';
  title.textContent = 'StickyDot';

  const modeSwitch = document.createElement('div');
  modeSwitch.className = 'sd-mode-switch';

  const writeModeBtn = makeButton('sd-mode-btn is-active', 'Write', 'Edit text');
  const drawModeBtn = makeButton('sd-mode-btn', 'Draw', 'Draw over note');
  keepFocusOnMouseDown(writeModeBtn);
  keepFocusOnMouseDown(drawModeBtn);
  modeSwitch.append(writeModeBtn, drawModeBtn);

  const headerRight = document.createElement('div');
  headerRight.className = 'sd-header-right';

  const saveIndicator = document.createElement('span');
  saveIndicator.className = 'sd-save-indicator';

  const closeBtn = makeButton('sd-close-btn', '×', 'Close');
  headerRight.append(saveIndicator, closeBtn);

  header.append(title, modeSwitch, headerRight);

  // --- Write toolbar ---
  const writeToolbar = document.createElement('div');
  writeToolbar.className = 'sd-toolbar sd-write-toolbar';

  const formatRow = document.createElement('div');
  formatRow.className = 'sd-toolbar-row';

  const boldBtn = makeButton('sd-tool-btn', 'B', 'Bold');
  boldBtn.style.fontWeight = '700';
  const italicBtn = makeButton('sd-tool-btn', 'I', 'Italic');
  italicBtn.style.fontStyle = 'italic';
  const underlineBtn = makeButton('sd-tool-btn', 'U', 'Underline');
  underlineBtn.style.textDecoration = 'underline';
  const bulletBtn = makeButton('sd-tool-btn', '• List', 'Bullet list');
  const checkBtn = makeButton('sd-tool-btn', '☑ List', 'Checklist');

  for (const b of [boldBtn, italicBtn, underlineBtn, bulletBtn, checkBtn]) {
    keepFocusOnMouseDown(b);
    formatRow.appendChild(b);
  }

  const fontSelect = document.createElement('select');
  fontSelect.className = 'sd-select';
  fontSelect.title = 'Font family';
  const defaultFontOpt = document.createElement('option');
  defaultFontOpt.value = '';
  defaultFontOpt.textContent = 'Font';
  fontSelect.appendChild(defaultFontOpt);
  for (const font of FONTS) {
    const opt = document.createElement('option');
    opt.value = font.value;
    opt.textContent = font.label;
    fontSelect.appendChild(opt);
  }

  const sizeSelect = document.createElement('select');
  sizeSelect.className = 'sd-select';
  sizeSelect.title = 'Text size';
  const defaultSizeOpt = document.createElement('option');
  defaultSizeOpt.value = '';
  defaultSizeOpt.textContent = 'Size';
  sizeSelect.appendChild(defaultSizeOpt);
  for (const sz of TEXT_SIZES) {
    const opt = document.createElement('option');
    opt.value = sz.value;
    opt.textContent = sz.label;
    sizeSelect.appendChild(opt);
  }

  const styleRow = document.createElement('div');
  styleRow.className = 'sd-toolbar-row';

  const textColorWrap = document.createElement('label');
  textColorWrap.className = 'sd-color-label';
  textColorWrap.title = 'Text colour';
  const textColorGlyph = document.createElement('span');
  textColorGlyph.textContent = 'A';
  const textColorInput = document.createElement('input');
  textColorInput.type = 'color';
  textColorInput.className = 'sd-color-input';
  textColorInput.value = '#1f2937';
  textColorWrap.append(textColorGlyph, textColorInput);

  const highlightWrap = document.createElement('label');
  highlightWrap.className = 'sd-color-label';
  highlightWrap.title = 'Highlight colour';
  const highlightGlyph = document.createElement('span');
  highlightGlyph.textContent = 'Hi';
  const highlightInput = document.createElement('input');
  highlightInput.type = 'color';
  highlightInput.className = 'sd-color-input';
  highlightInput.value = '#fef08a';
  highlightWrap.append(highlightGlyph, highlightInput);

  const noteSwatches = document.createElement('div');
  noteSwatches.className = 'sd-swatches';
  const noteSwatchBtns = new Map();
  for (const col of NOTE_COLORS) {
    const sw = makeButton('sd-swatch', '', `Note colour: ${col.label}`);
    sw.style.background = col.dot;
    keepFocusOnMouseDown(sw);
    sw.addEventListener('click', () => {
      theme = col;
      applyTheme();
      if (onColorPreview) onColorPreview(col.dot);
      if (isPersisted) scheduleAutosave();
    });
    noteSwatchBtns.set(col.id, sw);
    noteSwatches.appendChild(sw);
  }

  styleRow.append(fontSelect, sizeSelect, textColorWrap, highlightWrap, noteSwatches);
  writeToolbar.append(formatRow, styleRow);

  // --- Draw toolbar ---
  const drawToolbar = document.createElement('div');
  drawToolbar.className = 'sd-toolbar sd-draw-toolbar';
  drawToolbar.style.display = 'none';

  const drawToolRow = document.createElement('div');
  drawToolRow.className = 'sd-toolbar-row';

  const penBtn = makeButton('sd-tool-btn is-active', 'Pen', 'Pen tool');
  const highlighterBtn = makeButton('sd-tool-btn', 'Marker', 'Highlighter (semi-transparent)');
  const eraserBtn = makeButton('sd-tool-btn', 'Eraser', 'Erase whole stroke');
  const undoBtn = makeButton('sd-tool-btn', 'Undo', 'Undo stroke');
  const redoBtn = makeButton('sd-tool-btn', 'Redo', 'Redo stroke');
  const clearBtn = makeButton('sd-tool-btn sd-tool-btn-danger', 'Clear', 'Clear drawing');

  for (const b of [penBtn, highlighterBtn, eraserBtn, undoBtn, redoBtn, clearBtn]) {
    keepFocusOnMouseDown(b);
    drawToolRow.appendChild(b);
  }

  const drawStyleRow = document.createElement('div');
  drawStyleRow.className = 'sd-toolbar-row';

  const drawSwatches = document.createElement('div');
  drawSwatches.className = 'sd-swatches';
  const drawSwatchBtns = [];
  for (const col of DRAW_COLORS) {
    const sw = makeButton('sd-swatch', '', `Draw colour: ${col.label}`);
    sw.style.background = col.value;
    sw.dataset.color = col.value;
    keepFocusOnMouseDown(sw);
    sw.addEventListener('click', () => {
      drawColor = col.value;
      drawColorPicker.value = col.value;
      if (drawTool === 'eraser') setDrawTool('pen');
      updateDrawControls();
    });
    drawSwatchBtns.push(sw);
    drawSwatches.appendChild(sw);
  }

  const drawColorPicker = document.createElement('input');
  drawColorPicker.type = 'color';
  drawColorPicker.className = 'sd-color-input sd-draw-color-picker';
  drawColorPicker.title = 'Custom drawing colour';
  drawColorPicker.value = drawColor;
  drawColorPicker.addEventListener('input', () => {
    drawColor = drawColorPicker.value;
    if (drawTool === 'eraser') setDrawTool('pen');
    updateDrawControls();
  });

  const thicknessGroup = document.createElement('div');
  thicknessGroup.className = 'sd-thickness-group';
  const thicknessBtns = [];
  for (const th of DRAW_THICKNESSES) {
    const btn = makeButton('sd-thickness-btn', '', `${th.label} (${th.size}px)`);
    btn.dataset.size = String(th.size);
    const dot = document.createElement('span');
    dot.className = 'sd-thickness-dot';
    dot.style.width = `${Math.max(4, Math.min(12, th.size + 1))}px`;
    dot.style.height = `${Math.max(4, Math.min(12, th.size + 1))}px`;
    btn.appendChild(dot);
    keepFocusOnMouseDown(btn);
    btn.addEventListener('click', () => {
      drawSize = th.size;
      updateDrawControls();
    });
    thicknessBtns.push(btn);
    thicknessGroup.appendChild(btn);
  }

  drawStyleRow.append(drawSwatches, drawColorPicker, thicknessGroup);

  // Inline confirmation bar for Clear (avoids native window.confirm popups).
  const clearConfirmBar = document.createElement('div');
  clearConfirmBar.className = 'sd-clear-confirm';
  clearConfirmBar.style.display = 'none';
  const clearConfirmText = document.createElement('span');
  clearConfirmText.textContent = 'Clear all strokes?';
  const clearYesBtn = makeButton('sd-btn sd-btn-danger-solid', 'Clear', 'Confirm clear');
  const clearCancelBtn = makeButton('sd-btn sd-btn-ghost', 'Cancel', 'Cancel');
  clearConfirmBar.append(clearConfirmText, clearYesBtn, clearCancelBtn);

  drawToolbar.append(drawToolRow, drawStyleRow, clearConfirmBar);

  // --- Shared scrollable body: text editor + vector drawing layer ---
  const body = document.createElement('div');
  body.className = 'sd-note-body';

  const stage = document.createElement('div');
  stage.className = 'sd-canvas-stage';

  const editorHost = document.createElement('div');
  editorHost.className = 'sd-editor-host';

  const drawSvg = document.createElementNS(SVG_NS, 'svg');
  drawSvg.classList.add('sd-draw-svg');
  drawSvg.setAttribute('aria-hidden', 'true');

  const drawOverlay = document.createElement('div');
  drawOverlay.className = 'sd-draw-overlay';
  drawOverlay.style.display = 'none';

  stage.append(editorHost, drawSvg, drawOverlay);
  body.appendChild(stage);

  // --- Status & Footer ---
  const statusEl = document.createElement('div');
  statusEl.className = 'sd-status';

  const footer = document.createElement('div');
  footer.className = 'sd-note-footer';

  const deleteBtn = makeButton('sd-btn sd-btn-delete', 'Delete', 'Delete note');
  const saveBtn = makeButton('sd-btn sd-btn-save', 'Save', 'Save note');
  footer.append(deleteBtn, saveBtn);

  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'sd-resize-handle';
  resizeHandle.title = 'Resize note';

  card.append(header, writeToolbar, drawToolbar, body, statusEl, footer, resizeHandle);

  // --- TipTap editor setup ---
  const editor = createNoteEditor({
    element: editorHost,
    content: ensureTipTapDoc(note),
    onUpdate: () => {
      updateWriteToolbarState();
      syncDrawingStageSize();
    },
    onSelectionUpdate: () => {
      updateWriteToolbarState();
    },
  });

  // --- Helpers ---
  function applyTheme() {
    card.style.background = theme.bg;
    card.style.borderColor = theme.border;
    header.style.background = theme.header;
    header.style.borderBottomColor = theme.border;
    title.style.color = theme.text;
    closeBtn.style.color = theme.text;
    footer.style.borderTopColor = theme.border;
    for (const [id, sw] of noteSwatchBtns.entries()) {
      sw.classList.toggle('is-active', id === theme.id);
    }
  }

  function applyPosition(pos) {
    const x = clamp(pos.x, 8, window.innerWidth - currentSize.width - 8);
    const y = clamp(pos.y, 8, window.innerHeight - currentSize.height - 8);
    card.style.left = `${Math.round(x)}px`;
    card.style.top = `${Math.round(y)}px`;
  }

  function updateWriteToolbarState() {
    boldBtn.classList.toggle('is-active', editor.isActive('bold'));
    italicBtn.classList.toggle('is-active', editor.isActive('italic'));
    underlineBtn.classList.toggle('is-active', editor.isActive('underline'));
    bulletBtn.classList.toggle('is-active', editor.isActive('bulletList'));
    checkBtn.classList.toggle('is-active', editor.isActive('taskList'));

    const textStyleAttrs = editor.getAttributes('textStyle') || {};
    fontSelect.value = textStyleAttrs.fontFamily || '';
    sizeSelect.value = textStyleAttrs.fontSize || '';
    if (textStyleAttrs.color) {
      textColorInput.value = textStyleAttrs.color;
    }
  }

  function updateDrawControls() {
    penBtn.classList.toggle('is-active', drawTool === 'pen');
    highlighterBtn.classList.toggle('is-active', drawTool === 'highlighter');
    eraserBtn.classList.toggle('is-active', drawTool === 'eraser');

    undoBtn.disabled = !history.canUndo();
    redoBtn.disabled = !history.canRedo();
    clearBtn.disabled = !hasDrawingStrokes(history.get());

    for (const sw of drawSwatchBtns) {
      sw.classList.toggle(
        'is-active',
        drawTool !== 'eraser' && sw.dataset.color.toLowerCase() === drawColor.toLowerCase()
      );
    }
    for (const btn of thicknessBtns) {
      btn.classList.toggle('is-active', Number(btn.dataset.size) === drawSize);
    }

    drawOverlay.style.cursor = buildToolCursor({
      tool: drawTool,
      color: drawColor,
      size: drawSize,
    });
  }

  function setDrawTool(nextTool) {
    drawTool = nextTool;
    clearConfirmBar.style.display = 'none';
    updateDrawControls();
  }

  function setMode(nextMode) {
    mode = nextMode;
    const isDraw = mode === 'draw';

    writeModeBtn.classList.toggle('is-active', !isDraw);
    drawModeBtn.classList.toggle('is-active', isDraw);

    writeToolbar.style.display = isDraw ? 'none' : 'flex';
    drawToolbar.style.display = isDraw ? 'flex' : 'none';
    clearConfirmBar.style.display = 'none';

    // In Draw mode, overlay captures all pointer events above the editor.
    // In Write mode, overlay is hidden so typing, selection & checkboxes work normally.
    drawOverlay.style.display = isDraw ? 'block' : 'none';
    editorHost.classList.toggle('is-draw-mode', isDraw);

    if (isDraw) {
      editor.commands.blur();
      syncDrawingStageSize();
      updateDrawControls();
    } else {
      editor.commands.focus();
    }
  }

  function syncDrawingStageSize() {
    const drawing = history.get();
    const bounds = getDrawingBounds(drawing);
    const width = Math.max(
      body.clientWidth || currentSize.width,
      editorHost.scrollWidth || 0,
      bounds.maxX
    );
    const height = Math.max(
      body.clientHeight || 120,
      editorHost.scrollHeight || 0,
      bounds.maxY
    );

    stage.style.width = `${Math.ceil(width)}px`;
    stage.style.height = `${Math.ceil(height)}px`;
    renderDrawingToSvg(drawSvg, drawing, width, height);
  }

  function buildPayload() {
    const content = editor.getJSON();
    const plainText = extractPlainTextFromDoc(content);
    const drawing = history.get();
    return {
      content,
      plainText,
      text: plainText,
      drawing,
      backgroundColor: theme.bg,
      color: theme.dot,
      position: userPosition,
      size: { width: Math.round(currentSize.width), height: Math.round(currentSize.height) },
    };
  }

  async function persistNote({ closeAfter = false } = {}) {
    if (destroyed) return false;
    const payload = buildPayload();

    if (closeAfter && isDocEmpty(payload.content) && !hasDrawingStrokes(payload.drawing)) {
      statusEl.textContent = 'Write a note or add a drawing before saving.';
      return false;
    }

    statusEl.textContent = '';
    saveIndicator.textContent = 'Saving...';

    try {
      await onSave(payload, { closeAfter });
      isPersisted = true;
      if (!destroyed) {
        saveIndicator.textContent = 'Saved';
        window.setTimeout(() => {
          if (!destroyed && saveIndicator.textContent === 'Saved') {
            saveIndicator.textContent = '';
          }
        }, 1200);
      }
      return true;
    } catch (err) {
      if (!destroyed) {
        saveIndicator.textContent = '';
        statusEl.textContent = err.message || 'Failed to save note.';
      }
      return false;
    }
  }

  function scheduleAutosave() {
    if (autosaveTimer !== null) {
      window.clearTimeout(autosaveTimer);
    }
    saveIndicator.textContent = 'Saving...';
    autosaveTimer = window.setTimeout(() => {
      autosaveTimer = null;
      const payload = buildPayload();
      // Only skip autosave if the note has never been saved and is completely empty.
      if (!isPersisted && isDocEmpty(payload.content) && !hasDrawingStrokes(payload.drawing)) {
        saveIndicator.textContent = '';
        return;
      }
      persistNote({ closeAfter: false });
    }, AUTOSAVE_DELAY_MS);
  }

  // --- Wire Write toolbar ---
  boldBtn.addEventListener('click', () => editor.chain().focus().toggleBold().run());
  italicBtn.addEventListener('click', () => editor.chain().focus().toggleItalic().run());
  underlineBtn.addEventListener('click', () => editor.chain().focus().toggleUnderline().run());
  bulletBtn.addEventListener('click', () => editor.chain().focus().toggleBulletList().run());
  checkBtn.addEventListener('click', () => editor.chain().focus().toggleTaskList().run());

  fontSelect.addEventListener('change', () => {
    if (fontSelect.value) {
      editor.chain().focus().setFontFamily(fontSelect.value).run();
    } else {
      editor.chain().focus().unsetFontFamily().run();
    }
  });

  sizeSelect.addEventListener('change', () => {
    if (sizeSelect.value) {
      editor.chain().focus().setFontSize(sizeSelect.value).run();
    } else {
      editor.chain().focus().unsetFontSize().run();
    }
  });

  textColorInput.addEventListener('input', () => {
    editor.chain().focus().setColor(textColorInput.value).run();
  });

  highlightInput.addEventListener('input', () => {
    editor.chain().focus().setHighlight({ color: highlightInput.value }).run();
  });

  // --- Wire Draw toolbar & mode switch ---
  writeModeBtn.addEventListener('click', () => setMode('write'));
  drawModeBtn.addEventListener('click', () => setMode('draw'));

  penBtn.addEventListener('click', () => setDrawTool('pen'));
  highlighterBtn.addEventListener('click', () => setDrawTool('highlighter'));
  eraserBtn.addEventListener('click', () => setDrawTool('eraser'));

  undoBtn.addEventListener('click', () => {
    if (history.undo()) {
      syncDrawingStageSize();
      updateDrawControls();
      scheduleAutosave();
    }
  });

  redoBtn.addEventListener('click', () => {
    if (history.redo()) {
      syncDrawingStageSize();
      updateDrawControls();
      scheduleAutosave();
    }
  });

  clearBtn.addEventListener('click', () => {
    if (!hasDrawingStrokes(history.get())) return;
    clearConfirmBar.style.display = 'flex';
  });

  clearCancelBtn.addEventListener('click', () => {
    clearConfirmBar.style.display = 'none';
  });

  clearYesBtn.addEventListener('click', () => {
    clearConfirmBar.style.display = 'none';
    if (history.clear()) {
      syncDrawingStageSize();
      updateDrawControls();
      scheduleAutosave();
    }
  });

  // --- Drawing Pointer Events (mouse, touch, stylus) ---
  function getStagePoint(event) {
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    // Stylus/pen provides real pressure; mouse/touch defaults to 0.5 and simulates pressure.
    const hasRealPressure = event.pointerType === 'pen' && event.pressure > 0;
    return {
      pt: createStrokePoint(x, y, hasRealPressure ? event.pressure : 0.5),
      simulatePressure: !hasRealPressure,
      x,
      y,
    };
  }

  function tryEraseAt(x, y) {
    const updated = history.eraseAt(x, y, 6);
    if (updated) {
      syncDrawingStageSize();
      updateDrawControls();
      scheduleAutosave();
    }
  }

  function safeCapture(el, pointerId) {
    try {
      el.setPointerCapture?.(pointerId);
    } catch {
      // Some touch/pen drivers and synthetic events don't expose an active capture id.
    }
  }

  function safeRelease(el, pointerId) {
    try {
      if (el.hasPointerCapture?.(pointerId)) {
        el.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore release errors when pointer was already released.
    }
  }

  drawOverlay.addEventListener('pointerdown', (event) => {
    if (mode !== 'draw') return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;

    event.preventDefault();
    event.stopPropagation();
    safeCapture(drawOverlay, event.pointerId);

    const { pt, simulatePressure, x, y } = getStagePoint(event);

    if (drawTool === 'eraser') {
      isErasing = true;
      tryEraseAt(x, y);
      return;
    }

    activeStroke = {
      id: makeStrokeId(),
      tool: drawTool === 'highlighter' ? 'highlighter' : 'pen',
      color: drawColor,
      size: drawSize,
      simulatePressure,
      points: [pt],
    };

    activePathEl = document.createElementNS(SVG_NS, 'path');
    activePathEl.setAttribute('fill', activeStroke.color);
    const opacity = getStrokeOpacity(activeStroke);
    if (opacity < 1) {
      activePathEl.setAttribute('fill-opacity', String(opacity));
    }
    activePathEl.setAttribute('d', strokeToSvgPath(activeStroke));
    drawSvg.appendChild(activePathEl);
  });

  drawOverlay.addEventListener('pointermove', (event) => {
    if (mode !== 'draw') return;
    if (isErasing) {
      event.preventDefault();
      event.stopPropagation();
      const { x, y } = getStagePoint(event);
      tryEraseAt(x, y);
      return;
    }
    if (!activeStroke || !activePathEl) return;

    event.preventDefault();
    event.stopPropagation();
    const { pt } = getStagePoint(event);
    const last = activeStroke.points[activeStroke.points.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 1.2) return;

    activeStroke.points.push(pt);
    activePathEl.setAttribute('d', strokeToSvgPath(activeStroke));
  });

  function finishPointerDraw(event) {
    if (isErasing) {
      isErasing = false;
      safeRelease(drawOverlay, event.pointerId);
      return;
    }
    if (!activeStroke) return;

    safeRelease(drawOverlay, event.pointerId);

    history.pushStroke(activeStroke);
    activeStroke = null;
    activePathEl = null;

    syncDrawingStageSize();
    updateDrawControls();
    scheduleAutosave();
  }

  drawOverlay.addEventListener('pointerup', finishPointerDraw);
  drawOverlay.addEventListener('pointercancel', finishPointerDraw);

  // --- Drag to move note (header) ---
  let dragState = null;
  header.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = card.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
    };
    safeCapture(header, event.pointerId);
  });

  header.addEventListener('pointermove', (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    userPosition = {
      x: clamp(event.clientX - dragState.offsetX, 8, window.innerWidth - currentSize.width - 8),
      y: clamp(event.clientY - dragState.offsetY, 8, window.innerHeight - currentSize.height - 8),
    };
    applyPosition(userPosition);
  });

  function finishDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    safeRelease(header, event.pointerId);
    dragState = null;
    if (isPersisted) scheduleAutosave();
  }
  header.addEventListener('pointerup', finishDrag);
  header.addEventListener('pointercancel', finishDrag);

  // --- Resize note from bottom-right corner ---
  let resizeState = null;
  resizeHandle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    resizeState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startW: currentSize.width,
      startH: currentSize.height,
    };
    safeCapture(resizeHandle, event.pointerId);
  });

  resizeHandle.addEventListener('pointermove', (event) => {
    if (!resizeState || event.pointerId !== resizeState.pointerId) return;
    const maxW = Math.max(MIN_NOTE_SIZE.width, window.innerWidth - 20);
    const maxH = Math.max(MIN_NOTE_SIZE.height, window.innerHeight - 20);
    currentSize = {
      width: clamp(resizeState.startW + (event.clientX - resizeState.startX), MIN_NOTE_SIZE.width, maxW),
      height: clamp(resizeState.startH + (event.clientY - resizeState.startY), MIN_NOTE_SIZE.height, maxH),
    };
    card.style.width = `${Math.round(currentSize.width)}px`;
    card.style.height = `${Math.round(currentSize.height)}px`;
    syncDrawingStageSize();
  });

  function finishResize(event) {
    if (!resizeState || event.pointerId !== resizeState.pointerId) return;
    safeRelease(resizeHandle, event.pointerId);
    resizeState = null;
    syncDrawingStageSize();
    if (isPersisted) scheduleAutosave();
  }
  resizeHandle.addEventListener('pointerup', finishResize);
  resizeHandle.addEventListener('pointercancel', finishResize);

  // Keep drawing overlay sized to the text/note area as content changes.
  const resizeObserver = new ResizeObserver(() => {
    if (!destroyed) syncDrawingStageSize();
  });
  resizeObserver.observe(editorHost);
  resizeObserver.observe(body);

  // --- Footer buttons ---
  closeBtn.addEventListener('click', () => onClose());

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    const ok = await persistNote({ closeAfter: true });
    if (!ok && !destroyed) {
      saveBtn.disabled = false;
    }
  });

  deleteBtn.addEventListener('click', async () => {
    deleteBtn.disabled = true;
    try {
      await onDelete();
    } catch (err) {
      if (!destroyed) {
        statusEl.textContent = err.message || 'Failed to delete note.';
        deleteBtn.disabled = false;
      }
    }
  });

  // Initial setup
  applyTheme();
  applyPosition(userPosition || defaultPosition);
  updateWriteToolbarState();
  updateDrawControls();
  syncDrawingStageSize();
  window.requestAnimationFrame(() => {
    if (!destroyed) {
      syncDrawingStageSize();
      editor.commands.focus();
    }
  });

  return {
    cardEl: card,
    updateAnchorPosition(fallbackPos) {
      // If user manually dragged the note, keep their dragged position (clamped).
      applyPosition(userPosition || fallbackPos);
    },
    destroy() {
      destroyed = true;
      if (autosaveTimer !== null) {
        window.clearTimeout(autosaveTimer);
      }
      resizeObserver.disconnect();
      editor.destroy();
      card.remove();
    },
  };
}
