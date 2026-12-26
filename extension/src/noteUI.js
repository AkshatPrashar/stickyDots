import {
  NOTE_COLORS,
  DEFAULT_NOTE_COLOR,
  INK_COLOR,
  getNoteTheme,
  FONTS,
  TEXT_SIZES,
  TEXT_COLOR_SWATCHES,
  HIGHLIGHT_SWATCHES,
  DRAW_COLORS,
  DRAW_THICKNESSES,
  DEFAULT_NOTE_SIZE,
  MIN_NOTE_SIZE,
} from './constants.js';
import { ensureTipTapDoc, extractPlainTextFromDoc, isDocEmpty } from './docUtils.js';
import { createNoteEditor } from './editor.js';
import { createLucideIcon } from './icons.js';
import {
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
const TEXT_AUTOSAVE_MS = 450;
const DRAW_AUTOSAVE_MS = 350;
const SAVED_FADE_DELAY_MS = 1200;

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

function makeIconButton({ icon, text, className = 'sd-tool-btn', title, ariaLabel, iconSize = 18 }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  if (title) btn.title = title;
  if (ariaLabel || title) btn.setAttribute('aria-label', ariaLabel || title);
  if (icon) {
    btn.appendChild(createLucideIcon(icon, iconSize));
  } else if (text) {
    btn.textContent = text;
  }
  return btn;
}

export function createNoteCard({
  note,
  defaultPosition,
  dotOrigin,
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
  let isDirty = false;
  let autosaveTimer = null;
  let savedFadeTimer = null;
  let activeStroke = null;
  let activePathEl = null;
  let activePointerId = null;
  let isErasing = false;
  let openPopover = null; // 'more' | 'aa' | 'textColor' | 'drawColor' | 'thickness' | null
  let confirmAction = null; // 'clear' | 'delete' | null
  let destroyed = false;

  const history = createDrawingHistory(note.drawing);

  // --- Card root ---
  const card = document.createElement('div');
  card.className = 'sd-note';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Sticky note');
  card.style.width = `${currentSize.width}px`;
  card.style.height = `${currentSize.height}px`;

  // Stop typing/clicking inside a note from triggering website shortcuts or selections.
  for (const evtName of ['keydown', 'keyup', 'keypress', 'mousedown', 'mouseup', 'pointerdown']) {
    card.addEventListener(evtName, (event) => {
      event.stopPropagation();
    });
  }

  // Close popovers on Escape.
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openPopover) {
      event.preventDefault();
      closePopovers();
    }
  });

  // Close open popover when clicking anywhere else inside the note.
  card.addEventListener('mousedown', (event) => {
    if (!openPopover) return;
    if (
      event.target.closest('.sd-popover') ||
      event.target.closest('[data-popover-trigger]')
    ) {
      return;
    }
    closePopovers();
  });

  // --- Slim 40px Header (drag area, no title) ---
  const header = document.createElement('div');
  header.className = 'sd-note-header';

  const modeSwitch = document.createElement('div');
  modeSwitch.className = 'sd-mode-switch';
  modeSwitch.setAttribute('role', 'group');
  modeSwitch.setAttribute('aria-label', 'Note mode');

  const writeModeBtn = makeIconButton({
    icon: 'pencil',
    className: 'sd-mode-btn is-active',
    title: 'Write mode',
    ariaLabel: 'Write mode',
    iconSize: 15,
  });
  writeModeBtn.setAttribute('aria-pressed', 'true');

  const drawModeBtn = makeIconButton({
    icon: 'brush',
    className: 'sd-mode-btn',
    title: 'Draw mode',
    ariaLabel: 'Draw mode',
    iconSize: 15,
  });
  drawModeBtn.setAttribute('aria-pressed', 'false');

  keepFocusOnMouseDown(writeModeBtn);
  keepFocusOnMouseDown(drawModeBtn);
  modeSwitch.append(writeModeBtn, drawModeBtn);

  const headerRight = document.createElement('div');
  headerRight.className = 'sd-header-right';

  const saveIndicator = document.createElement('span');
  saveIndicator.className = 'sd-save-indicator';
  saveIndicator.setAttribute('aria-live', 'polite');

  const moreBtn = makeIconButton({
    icon: 'ellipsis',
    className: 'sd-header-btn',
    title: 'More options',
    ariaLabel: 'More options',
    iconSize: 18,
  });
  moreBtn.dataset.popoverTrigger = 'more';
  moreBtn.setAttribute('aria-haspopup', 'true');
  moreBtn.setAttribute('aria-expanded', 'false');

  const closeBtn = makeIconButton({
    icon: 'x',
    className: 'sd-header-btn',
    title: 'Close note',
    ariaLabel: 'Close note',
    iconSize: 18,
  });

  headerRight.append(saveIndicator, moreBtn, closeBtn);
  header.append(modeSwitch, headerRight);

  // --- Shared scrollable body: TipTap editor + vector SVG drawing ---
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

  // --- Floating status error toast (only shown if save/delete fails) ---
  const errorEl = document.createElement('div');
  errorEl.className = 'sd-error';
  errorEl.setAttribute('role', 'alert');

  // --- Compact floating bottom toolbar (white, 10px corners, soft shadow) ---
  const toolbarDock = document.createElement('div');
  toolbarDock.className = 'sd-toolbar-dock';

  // Write mode bar (7 x 32px buttons = 244px total, fits 280px min width!)
  const writeBar = document.createElement('div');
  writeBar.className = 'sd-floating-bar';
  writeBar.setAttribute('role', 'toolbar');
  writeBar.setAttribute('aria-label', 'Formatting tools');

  const boldBtn = makeIconButton({ icon: 'bold', title: 'Bold', ariaLabel: 'Bold' });
  const italicBtn = makeIconButton({ icon: 'italic', title: 'Italic', ariaLabel: 'Italic' });
  const underlineBtn = makeIconButton({ icon: 'underline', title: 'Underline', ariaLabel: 'Underline' });
  const bulletBtn = makeIconButton({ icon: 'list', title: 'Bullet list', ariaLabel: 'Bullet list' });
  const checkBtn = makeIconButton({ icon: 'listTodo', title: 'Checklist', ariaLabel: 'Checklist' });
  const aaBtn = makeIconButton({
    text: 'Aa',
    className: 'sd-tool-btn sd-tool-aa',
    title: 'Font and size',
    ariaLabel: 'Font and size',
  });
  aaBtn.dataset.popoverTrigger = 'aa';
  aaBtn.setAttribute('aria-haspopup', 'true');
  aaBtn.setAttribute('aria-expanded', 'false');

  const textColorMenuBtn = makeIconButton({
    icon: 'palette',
    title: 'Text and highlight colours',
    ariaLabel: 'Text and highlight colours',
  });
  textColorMenuBtn.dataset.popoverTrigger = 'textColor';
  textColorMenuBtn.setAttribute('aria-haspopup', 'true');
  textColorMenuBtn.setAttribute('aria-expanded', 'false');

  for (const b of [boldBtn, italicBtn, underlineBtn, bulletBtn, checkBtn, aaBtn, textColorMenuBtn]) {
    keepFocusOnMouseDown(b);
    writeBar.appendChild(b);
  }

  // Draw mode bar (7 x 32px buttons = 244px total, fits 280px min width!)
  const drawBar = document.createElement('div');
  drawBar.className = 'sd-floating-bar';
  drawBar.setAttribute('role', 'toolbar');
  drawBar.setAttribute('aria-label', 'Drawing tools');
  drawBar.style.display = 'none';

  const penBtn = makeIconButton({ icon: 'penTool', title: 'Pen', ariaLabel: 'Pen tool' });
  penBtn.classList.add('is-active');
  const highlighterBtn = makeIconButton({
    icon: 'highlighter',
    title: 'Marker',
    ariaLabel: 'Marker highlighter tool',
  });
  const eraserBtn = makeIconButton({
    icon: 'eraser',
    title: 'Eraser (removes whole stroke)',
    ariaLabel: 'Eraser tool',
  });

  const drawColorMenuBtn = makeIconButton({
    title: 'Drawing colour',
    ariaLabel: 'Drawing colour',
  });
  drawColorMenuBtn.dataset.popoverTrigger = 'drawColor';
  drawColorMenuBtn.setAttribute('aria-haspopup', 'true');
  drawColorMenuBtn.setAttribute('aria-expanded', 'false');
  const drawColorIndicator = document.createElement('span');
  drawColorIndicator.className = 'sd-color-dot-indicator';
  drawColorMenuBtn.appendChild(drawColorIndicator);

  const thicknessMenuBtn = makeIconButton({
    title: 'Line thickness',
    ariaLabel: 'Line thickness',
  });
  thicknessMenuBtn.dataset.popoverTrigger = 'thickness';
  thicknessMenuBtn.setAttribute('aria-haspopup', 'true');
  thicknessMenuBtn.setAttribute('aria-expanded', 'false');
  const thicknessIndicator = document.createElement('span');
  thicknessIndicator.className = 'sd-thickness-dot';
  thicknessMenuBtn.appendChild(thicknessIndicator);

  const undoBtn = makeIconButton({ icon: 'undo', title: 'Undo', ariaLabel: 'Undo stroke' });
  const redoBtn = makeIconButton({ icon: 'redo', title: 'Redo', ariaLabel: 'Redo stroke' });

  for (const b of [
    penBtn,
    highlighterBtn,
    eraserBtn,
    drawColorMenuBtn,
    thicknessMenuBtn,
    undoBtn,
    redoBtn,
  ]) {
    keepFocusOnMouseDown(b);
    drawBar.appendChild(b);
  }

  toolbarDock.append(writeBar, drawBar);

  // --- Popovers ---
  // 1) "..." menu (paper colours, clear drawing, delete note)
  const morePopover = document.createElement('div');
  morePopover.className = 'sd-popover sd-popover-more';
  morePopover.setAttribute('role', 'menu');
  morePopover.style.display = 'none';

  const paperLabel = document.createElement('div');
  paperLabel.className = 'sd-popover-label';
  paperLabel.textContent = 'Note colour';

  const paperSwatches = document.createElement('div');
  paperSwatches.className = 'sd-swatch-row';
  const paperSwatchBtns = new Map();
  for (const col of NOTE_COLORS) {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'sd-paper-swatch';
    sw.style.background = col.bg;
    sw.style.setProperty('--swatch-dot', col.dot);
    sw.title = col.label;
    sw.setAttribute('aria-label', `${col.label} paper`);
    sw.addEventListener('click', () => {
      theme = col;
      applyTheme();
      if (onColorPreview) onColorPreview(col.dot);
      markDirtyAndSchedule(TEXT_AUTOSAVE_MS);
    });
    paperSwatchBtns.set(col.id, sw);
    paperSwatches.appendChild(sw);
  }

  const menuDivider = document.createElement('div');
  menuDivider.className = 'sd-popover-divider';

  const clearMenuBtn = document.createElement('button');
  clearMenuBtn.type = 'button';
  clearMenuBtn.className = 'sd-menu-item';
  clearMenuBtn.appendChild(createLucideIcon('eraser', 16));
  const clearMenuLabel = document.createElement('span');
  clearMenuLabel.textContent = 'Clear drawing';
  clearMenuBtn.appendChild(clearMenuLabel);

  const deleteMenuBtn = document.createElement('button');
  deleteMenuBtn.type = 'button';
  deleteMenuBtn.className = 'sd-menu-item sd-menu-item-danger';
  deleteMenuBtn.appendChild(createLucideIcon('trash', 16));
  const deleteMenuLabel = document.createElement('span');
  deleteMenuLabel.textContent = 'Delete note';
  deleteMenuBtn.appendChild(deleteMenuLabel);

  const confirmRow = document.createElement('div');
  confirmRow.className = 'sd-confirm-row';
  confirmRow.style.display = 'none';
  const confirmText = document.createElement('span');
  confirmText.className = 'sd-confirm-text';
  const confirmBtns = document.createElement('div');
  confirmBtns.className = 'sd-confirm-btns';
  const confirmCancelBtn = document.createElement('button');
  confirmCancelBtn.type = 'button';
  confirmCancelBtn.className = 'sd-mini-btn';
  confirmCancelBtn.textContent = 'Cancel';
  const confirmYesBtn = document.createElement('button');
  confirmYesBtn.type = 'button';
  confirmYesBtn.className = 'sd-mini-btn sd-mini-btn-danger';
  confirmYesBtn.textContent = 'Delete';
  confirmBtns.append(confirmCancelBtn, confirmYesBtn);
  confirmRow.append(confirmText, confirmBtns);

  morePopover.append(paperLabel, paperSwatches, menuDivider, clearMenuBtn, deleteMenuBtn, confirmRow);

  // 2) "Aa" popover (font family & size)
  const aaPopover = document.createElement('div');
  aaPopover.className = 'sd-popover sd-popover-bottom';
  aaPopover.style.display = 'none';

  const fontLabel = document.createElement('div');
  fontLabel.className = 'sd-popover-label';
  fontLabel.textContent = 'Font';

  const fontList = document.createElement('div');
  fontList.className = 'sd-chip-grid';
  const fontBtns = new Map();
  for (const font of FONTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sd-chip-btn';
    btn.textContent = font.label;
    btn.style.fontFamily = font.value;
    keepFocusOnMouseDown(btn);
    btn.addEventListener('click', () => {
      editor.chain().focus().setFontFamily(font.value).run();
      updateWriteToolbarState();
    });
    fontBtns.set(font.value, btn);
    fontList.appendChild(btn);
  }

  const sizeLabel = document.createElement('div');
  sizeLabel.className = 'sd-popover-label';
  sizeLabel.textContent = 'Size';

  const sizeRow = document.createElement('div');
  sizeRow.className = 'sd-chip-row';
  const sizeBtns = new Map();
  for (const sz of TEXT_SIZES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sd-chip-btn';
    btn.textContent = sz.label === 'Extra large' ? 'XL' : sz.label;
    btn.title = sz.label;
    keepFocusOnMouseDown(btn);
    btn.addEventListener('click', () => {
      editor.chain().focus().setFontSize(sz.value).run();
      updateWriteToolbarState();
    });
    sizeBtns.set(sz.value, btn);
    sizeRow.appendChild(btn);
  }

  aaPopover.append(fontLabel, fontList, sizeLabel, sizeRow);

  // 3) Text & highlight colour popover
  const textColorPopover = document.createElement('div');
  textColorPopover.className = 'sd-popover sd-popover-bottom';
  textColorPopover.style.display = 'none';

  const tcLabel = document.createElement('div');
  tcLabel.className = 'sd-popover-label';
  tcLabel.textContent = 'Text colour';

  const tcRow = document.createElement('div');
  tcRow.className = 'sd-swatch-row';
  for (const sw of TEXT_COLOR_SWATCHES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sd-color-swatch';
    btn.style.background = sw.value;
    btn.title = sw.label;
    btn.setAttribute('aria-label', `Text colour ${sw.label}`);
    keepFocusOnMouseDown(btn);
    btn.addEventListener('click', () => {
      editor.chain().focus().setColor(sw.value).run();
    });
    tcRow.appendChild(btn);
  }
  const customTextColor = document.createElement('input');
  customTextColor.type = 'color';
  customTextColor.className = 'sd-custom-color';
  customTextColor.title = 'Custom text colour';
  customTextColor.setAttribute('aria-label', 'Custom text colour');
  customTextColor.value = INK_COLOR;
  customTextColor.addEventListener('input', () => {
    editor.chain().focus().setColor(customTextColor.value).run();
  });
  tcRow.appendChild(customTextColor);

  const hiLabel = document.createElement('div');
  hiLabel.className = 'sd-popover-label';
  hiLabel.textContent = 'Highlight';

  const hiRow = document.createElement('div');
  hiRow.className = 'sd-swatch-row';
  for (const sw of HIGHLIGHT_SWATCHES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = sw.value ? 'sd-color-swatch' : 'sd-color-swatch sd-swatch-none';
    if (sw.value) {
      btn.style.background = sw.value;
    } else {
      btn.appendChild(createLucideIcon('x', 11));
    }
    btn.title = sw.value ? `Highlight ${sw.label}` : 'Remove highlight';
    btn.setAttribute('aria-label', btn.title);
    keepFocusOnMouseDown(btn);
    btn.addEventListener('click', () => {
      if (sw.value) {
        editor.chain().focus().setHighlight({ color: sw.value }).run();
      } else {
        editor.chain().focus().unsetHighlight().run();
      }
    });
    hiRow.appendChild(btn);
  }
  const customHighlight = document.createElement('input');
  customHighlight.type = 'color';
  customHighlight.className = 'sd-custom-color';
  customHighlight.title = 'Custom highlight colour';
  customHighlight.setAttribute('aria-label', 'Custom highlight colour');
  customHighlight.value = '#FFF0A0';
  customHighlight.addEventListener('input', () => {
    editor.chain().focus().setHighlight({ color: customHighlight.value }).run();
  });
  hiRow.appendChild(customHighlight);

  textColorPopover.append(tcLabel, tcRow, hiLabel, hiRow);

  // 4) Draw colour popover
  const drawColorPopover = document.createElement('div');
  drawColorPopover.className = 'sd-popover sd-popover-bottom';
  drawColorPopover.style.display = 'none';

  const dcLabel = document.createElement('div');
  dcLabel.className = 'sd-popover-label';
  dcLabel.textContent = 'Ink colour';

  const dcRow = document.createElement('div');
  dcRow.className = 'sd-swatch-row';
  const drawSwatchBtns = [];
  for (const col of DRAW_COLORS) {
    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'sd-color-swatch';
    sw.style.background = col.value;
    sw.dataset.color = col.value;
    sw.title = col.label;
    sw.setAttribute('aria-label', `Ink colour ${col.label}`);
    keepFocusOnMouseDown(sw);
    sw.addEventListener('click', () => {
      drawColor = col.value;
      customDrawColor.value = col.value;
      if (drawTool === 'eraser') drawTool = 'pen';
      updateDrawControls();
      closePopovers();
    });
    drawSwatchBtns.push(sw);
    dcRow.appendChild(sw);
  }
  const customDrawColor = document.createElement('input');
  customDrawColor.type = 'color';
  customDrawColor.className = 'sd-custom-color';
  customDrawColor.title = 'Custom ink colour';
  customDrawColor.setAttribute('aria-label', 'Custom ink colour');
  customDrawColor.value = drawColor;
  customDrawColor.addEventListener('input', () => {
    drawColor = customDrawColor.value;
    if (drawTool === 'eraser') drawTool = 'pen';
    updateDrawControls();
  });
  dcRow.appendChild(customDrawColor);
  drawColorPopover.append(dcLabel, dcRow);

  // 5) Draw thickness popover
  const thicknessPopover = document.createElement('div');
  thicknessPopover.className = 'sd-popover sd-popover-bottom sd-popover-compact';
  thicknessPopover.style.display = 'none';

  const thLabel = document.createElement('div');
  thLabel.className = 'sd-popover-label';
  thLabel.textContent = 'Thickness';

  const thRow = document.createElement('div');
  thRow.className = 'sd-chip-row';
  const thicknessBtns = [];
  for (const th of DRAW_THICKNESSES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sd-thickness-option';
    btn.dataset.size = String(th.size);
    btn.title = th.label;
    btn.setAttribute('aria-label', `${th.label} line`);
    const dot = document.createElement('span');
    dot.className = 'sd-thickness-dot';
    const visual = th.size === 3 ? 5 : th.size === 6 ? 9 : 14;
    dot.style.width = `${visual}px`;
    dot.style.height = `${visual}px`;
    const lbl = document.createElement('span');
    lbl.textContent = th.label;
    btn.append(dot, lbl);
    keepFocusOnMouseDown(btn);
    btn.addEventListener('click', () => {
      drawSize = th.size;
      updateDrawControls();
      closePopovers();
    });
    thicknessBtns.push(btn);
    thRow.appendChild(btn);
  }
  thicknessPopover.append(thLabel, thRow);

  // Corner resize handle (shown only on hover or keyboard focus)
  const resizeHandle = document.createElement('div');
  resizeHandle.className = 'sd-resize-handle';
  resizeHandle.title = 'Resize note';
  resizeHandle.setAttribute('role', 'separator');
  resizeHandle.setAttribute('aria-label', 'Resize note');
  resizeHandle.setAttribute('tabindex', '0');

  card.append(
    header,
    body,
    errorEl,
    toolbarDock,
    morePopover,
    aaPopover,
    textColorPopover,
    drawColorPopover,
    thicknessPopover,
    resizeHandle
  );

  // --- TipTap editor setup ---
  let suppressEditorUpdate = true;
  const editor = createNoteEditor({
    element: editorHost,
    content: ensureTipTapDoc(note),
    onUpdate: () => {
      if (suppressEditorUpdate) return;
      updateWriteToolbarState();
      syncDrawingStageSize();
      markDirtyAndSchedule(TEXT_AUTOSAVE_MS);
    },
    onSelectionUpdate: () => {
      updateWriteToolbarState();
    },
  });
  suppressEditorUpdate = false;

  // --- Popover helpers ---
  const POPOVERS = {
    more: { el: morePopover, trigger: moreBtn },
    aa: { el: aaPopover, trigger: aaBtn },
    textColor: { el: textColorPopover, trigger: textColorMenuBtn },
    drawColor: { el: drawColorPopover, trigger: drawColorMenuBtn },
    thickness: { el: thicknessPopover, trigger: thicknessMenuBtn },
  };

  function closePopovers() {
    openPopover = null;
    confirmAction = null;
    confirmRow.style.display = 'none';
    for (const { el, trigger } of Object.values(POPOVERS)) {
      el.style.display = 'none';
      trigger.setAttribute('aria-expanded', 'false');
    }
  }

  function togglePopover(name) {
    if (openPopover === name) {
      closePopovers();
      return;
    }
    closePopovers();
    openPopover = name;
    const entry = POPOVERS[name];
    if (!entry) return;

    if (name === 'more') {
      clearMenuBtn.disabled = !hasDrawingStrokes(history.get());
    }
    entry.el.style.display = 'block';
    entry.trigger.setAttribute('aria-expanded', 'true');
  }

  // --- Theme, position & toolbar state ---
  function applyTheme() {
    card.style.background = theme.bg;
    card.style.setProperty('--sd-scroll-thumb', theme.scrollThumb);
    card.style.setProperty('--sd-scroll-thumb-hover', theme.scrollThumbHover);
    for (const [id, sw] of paperSwatchBtns.entries()) {
      sw.classList.toggle('is-active', id === theme.id);
      sw.setAttribute('aria-pressed', id === theme.id ? 'true' : 'false');
    }
  }

  function applyPosition(pos) {
    const x = clamp(pos.x, 8, window.innerWidth - currentSize.width - 8);
    const y = clamp(pos.y, 8, window.innerHeight - currentSize.height - 8);
    card.style.left = `${Math.round(x)}px`;
    card.style.top = `${Math.round(y)}px`;
    return { x, y };
  }

  function applyOpenOrigin(cardPos) {
    if (!dotOrigin) return;
    const originX = clamp(dotOrigin.x - cardPos.x, 0, currentSize.width);
    const originY = clamp(dotOrigin.y - cardPos.y, 0, currentSize.height);
    card.style.transformOrigin = `${Math.round(originX)}px ${Math.round(originY)}px`;
  }

  function setActive(btn, active) {
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  function updateWriteToolbarState() {
    setActive(boldBtn, editor.isActive('bold'));
    setActive(italicBtn, editor.isActive('italic'));
    setActive(underlineBtn, editor.isActive('underline'));
    setActive(bulletBtn, editor.isActive('bulletList'));
    setActive(checkBtn, editor.isActive('taskList'));

    const textStyleAttrs = editor.getAttributes('textStyle') || {};
    const activeFont = textStyleAttrs.fontFamily || FONTS[0].value;
    const activeSize = textStyleAttrs.fontSize || '16px';

    for (const [val, btn] of fontBtns.entries()) {
      btn.classList.toggle('is-active', val === activeFont);
    }
    for (const [val, btn] of sizeBtns.entries()) {
      btn.classList.toggle('is-active', val === activeSize);
    }
    if (textStyleAttrs.color) {
      customTextColor.value = textStyleAttrs.color;
    }
  }

  function updateDrawControls() {
    setActive(penBtn, drawTool === 'pen');
    setActive(highlighterBtn, drawTool === 'highlighter');
    setActive(eraserBtn, drawTool === 'eraser');

    undoBtn.disabled = !history.canUndo();
    redoBtn.disabled = !history.canRedo();
    clearMenuBtn.disabled = !hasDrawingStrokes(history.get());

    drawColorIndicator.style.background = drawColor;
    const dotPx = drawSize === 3 ? 5 : drawSize === 6 ? 8 : 12;
    thicknessIndicator.style.width = `${dotPx}px`;
    thicknessIndicator.style.height = `${dotPx}px`;

    for (const sw of drawSwatchBtns) {
      sw.classList.toggle(
        'is-active',
        sw.dataset.color.toLowerCase() === drawColor.toLowerCase()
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

  function setMode(nextMode) {
    closePopovers();
    mode = nextMode;
    const isDraw = mode === 'draw';

    setActive(writeModeBtn, !isDraw);
    setActive(drawModeBtn, isDraw);

    writeBar.style.display = isDraw ? 'none' : 'flex';
    drawBar.style.display = isDraw ? 'flex' : 'none';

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
    const bodyWidth = body.clientWidth || currentSize.width;
    const bodyHeight = body.clientHeight || 160;
    const needsHorizontalScroll = bounds.maxX > bodyWidth + 2;

    // Never show a horizontal scrollbar unless a drawing actually extends past the note.
    body.classList.toggle('has-horizontal-drawing', needsHorizontalScroll);

    const width = needsHorizontalScroll ? bounds.maxX : bodyWidth;
    const height = Math.max(bodyHeight, editorHost.scrollHeight || 0, bounds.maxY);

    stage.style.width = `${Math.ceil(width)}px`;
    stage.style.height = `${Math.ceil(height)}px`;
    renderDrawingToSvg(drawSvg, drawing, width, height);
  }

  function showStatus(text, { fadeOut = false, isWarning = false } = {}) {
    if (destroyed) return;
    if (savedFadeTimer !== null) {
      window.clearTimeout(savedFadeTimer);
      savedFadeTimer = null;
    }
    saveIndicator.textContent = text;
    saveIndicator.classList.toggle('is-warning', isWarning);
    saveIndicator.classList.add('is-visible');
    if (fadeOut) {
      savedFadeTimer = window.setTimeout(() => {
        savedFadeTimer = null;
        if (!destroyed) {
          saveIndicator.classList.remove('is-visible');
        }
      }, SAVED_FADE_DELAY_MS);
    }
  }

  function applyInitialSyncBadge() {
    if (note.syncStatus === 'error' && note.syncError) {
      errorEl.textContent = note.syncError;
      showStatus('Not synced', { fadeOut: false, isWarning: true });
    } else if (note.syncStatus === 'pending' && note.ownerUserId) {
      showStatus('Not synced', { fadeOut: false, isWarning: true });
    }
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
      size: {
        width: Math.round(currentSize.width),
        height: Math.round(currentSize.height),
      },
    };
  }

  async function persistNote() {
    const payload = buildPayload();
    if (!isPersisted && isDocEmpty(payload.content) && !hasDrawingStrokes(payload.drawing)) {
      isDirty = false;
      return false;
    }

    isDirty = false;
    errorEl.textContent = '';

    try {
      const saved = await onSave(payload, { closeAfter: false });
      isPersisted = true;
      if (saved?.syncError) {
        errorEl.textContent = saved.syncError;
        showStatus('Not synced', { fadeOut: false, isWarning: true });
      } else if (saved?.authExpired) {
        showStatus('Log in to sync', { fadeOut: false, isWarning: true });
      } else if (saved?.offline || (saved?.note?.syncStatus === 'pending' && saved?.note?.ownerUserId)) {
        showStatus('Not synced', { fadeOut: false, isWarning: true });
      } else {
        showStatus('Saved', { fadeOut: true, isWarning: false });
      }
      return true;
    } catch (err) {
      isDirty = true;
      if (!destroyed) {
        errorEl.textContent = err.message || 'Could not save note.';
      }
      return false;
    }
  }

  function markDirtyAndSchedule(delayMs) {
    isDirty = true;
    if (autosaveTimer !== null) {
      window.clearTimeout(autosaveTimer);
    }
    autosaveTimer = window.setTimeout(() => {
      autosaveTimer = null;
      if (!destroyed) persistNote();
    }, delayMs);
  }

  function flushAutosave() {
    if (autosaveTimer !== null) {
      window.clearTimeout(autosaveTimer);
      autosaveTimer = null;
      persistNote();
    } else if (isDirty) {
      persistNote();
    }
  }

  // --- Wire header & popovers ---
  writeModeBtn.addEventListener('click', () => setMode('write'));
  drawModeBtn.addEventListener('click', () => setMode('draw'));
  moreBtn.addEventListener('click', () => togglePopover('more'));
  aaBtn.addEventListener('click', () => togglePopover('aa'));
  textColorMenuBtn.addEventListener('click', () => togglePopover('textColor'));
  drawColorMenuBtn.addEventListener('click', () => togglePopover('drawColor'));
  thicknessMenuBtn.addEventListener('click', () => togglePopover('thickness'));

  closeBtn.addEventListener('click', () => {
    flushAutosave();
    onClose();
  });

  // Wire "..." menu confirmations (clear drawing / delete note)
  clearMenuBtn.addEventListener('click', () => {
    if (!hasDrawingStrokes(history.get())) return;
    confirmAction = 'clear';
    confirmText.textContent = 'Clear all strokes?';
    confirmYesBtn.textContent = 'Clear';
    confirmRow.style.display = 'flex';
  });

  deleteMenuBtn.addEventListener('click', () => {
    confirmAction = 'delete';
    confirmText.textContent = 'Delete this note?';
    confirmYesBtn.textContent = 'Delete';
    confirmRow.style.display = 'flex';
  });

  confirmCancelBtn.addEventListener('click', () => {
    confirmAction = null;
    confirmRow.style.display = 'none';
  });

  confirmYesBtn.addEventListener('click', async () => {
    const action = confirmAction;
    confirmAction = null;
    confirmRow.style.display = 'none';

    if (action === 'clear') {
      closePopovers();
      if (history.clear()) {
        syncDrawingStageSize();
        updateDrawControls();
        markDirtyAndSchedule(DRAW_AUTOSAVE_MS);
      }
      return;
    }

    if (action === 'delete') {
      if (autosaveTimer !== null) {
        window.clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      isDirty = false;
      confirmYesBtn.disabled = true;
      try {
        await onDelete();
      } catch (err) {
        confirmYesBtn.disabled = false;
        if (!destroyed) {
          errorEl.textContent = err.message || 'Could not delete note.';
        }
      }
    }
  });

  // --- Wire Write toolbar ---
  boldBtn.addEventListener('click', () => editor.chain().focus().toggleBold().run());
  italicBtn.addEventListener('click', () => editor.chain().focus().toggleItalic().run());
  underlineBtn.addEventListener('click', () => editor.chain().focus().toggleUnderline().run());
  bulletBtn.addEventListener('click', () => editor.chain().focus().toggleBulletList().run());
  checkBtn.addEventListener('click', () => editor.chain().focus().toggleTaskList().run());

  // --- Wire Draw toolbar ---
  penBtn.addEventListener('click', () => {
    drawTool = 'pen';
    closePopovers();
    updateDrawControls();
  });
  highlighterBtn.addEventListener('click', () => {
    drawTool = 'highlighter';
    closePopovers();
    updateDrawControls();
  });
  eraserBtn.addEventListener('click', () => {
    drawTool = 'eraser';
    closePopovers();
    updateDrawControls();
  });

  undoBtn.addEventListener('click', () => {
    if (history.undo()) {
      syncDrawingStageSize();
      updateDrawControls();
      markDirtyAndSchedule(DRAW_AUTOSAVE_MS);
    }
  });

  redoBtn.addEventListener('click', () => {
    if (history.redo()) {
      syncDrawingStageSize();
      updateDrawControls();
      markDirtyAndSchedule(DRAW_AUTOSAVE_MS);
    }
  });

  // --- Drawing Pointer Events (continuous smooth strokes, mouse/touch/stylus) ---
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
      // Ignore release errors if capture already ended.
    }
  }

  function getStagePoint(event) {
    const rect = stage.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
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
      markDirtyAndSchedule(DRAW_AUTOSAVE_MS);
    }
  }

  function appendStrokeSample(event) {
    const { pt } = getStagePoint(event);
    const last = activeStroke.points[activeStroke.points.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.5) return false;
    activeStroke.points.push(pt);
    return true;
  }

  drawOverlay.addEventListener('pointerdown', (event) => {
    if (mode !== 'draw') return;
    if (event.button !== 0 && event.pointerType === 'mouse') return;

    closePopovers();
    event.preventDefault();
    event.stopPropagation();
    activePointerId = event.pointerId;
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
    if (activePointerId !== null && event.pointerId !== activePointerId) return;

    // If mouse button was released outside the window, finish cleanly instead of getting stuck.
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      if (isErasing || activeStroke) finishPointerDraw(event);
      return;
    }

    const samples =
      typeof event.getCoalescedEvents === 'function'
        ? event.getCoalescedEvents()
        : [];
    const eventsToProcess = samples.length > 0 ? samples : [event];

    if (isErasing) {
      event.preventDefault();
      event.stopPropagation();
      for (const ev of eventsToProcess) {
        const { x, y } = getStagePoint(ev);
        tryEraseAt(x, y);
      }
      return;
    }

    if (!activeStroke || !activePathEl) return;

    event.preventDefault();
    event.stopPropagation();
    let changed = false;
    for (const ev of eventsToProcess) {
      if (appendStrokeSample(ev)) changed = true;
    }
    if (changed) {
      activePathEl.setAttribute('d', strokeToSvgPath(activeStroke));
    }
  });

  function finishPointerDraw(event) {
    if (activePointerId !== null && event.pointerId !== activePointerId) return;
    safeRelease(drawOverlay, event.pointerId);
    activePointerId = null;

    if (isErasing) {
      isErasing = false;
      return;
    }
    if (!activeStroke) return;

    history.pushStroke(activeStroke);
    activeStroke = null;
    activePathEl = null;

    syncDrawingStageSize();
    updateDrawControls();
    markDirtyAndSchedule(DRAW_AUTOSAVE_MS);
  }

  drawOverlay.addEventListener('pointerup', finishPointerDraw);
  drawOverlay.addEventListener('pointercancel', finishPointerDraw);

  // --- Drag to move note (slim 40px header) ---
  let dragState = null;
  header.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button')) return;
    closePopovers();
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
    if (isPersisted) markDirtyAndSchedule(DRAW_AUTOSAVE_MS);
  }
  header.addEventListener('pointerup', finishDrag);
  header.addEventListener('pointercancel', finishDrag);

  // --- Resize note from bottom-right corner ---
  let resizeState = null;
  resizeHandle.addEventListener('pointerdown', (event) => {
    closePopovers();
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
      width: clamp(
        resizeState.startW + (event.clientX - resizeState.startX),
        MIN_NOTE_SIZE.width,
        maxW
      ),
      height: clamp(
        resizeState.startH + (event.clientY - resizeState.startY),
        MIN_NOTE_SIZE.height,
        maxH
      ),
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
    if (isPersisted) markDirtyAndSchedule(DRAW_AUTOSAVE_MS);
  }
  resizeHandle.addEventListener('pointerup', finishResize);
  resizeHandle.addEventListener('pointercancel', finishResize);

  // Keep drawing stage sized smoothly as content grows or note resizes.
  const resizeObserver = new ResizeObserver(() => {
    if (!destroyed) syncDrawingStageSize();
  });
  resizeObserver.observe(editorHost);
  resizeObserver.observe(body);

  // --- Initial setup + 150ms fade/scale opening animation ---
  applyTheme();
  const initialPos = applyPosition(userPosition || defaultPosition);
  applyOpenOrigin(initialPos);
  updateWriteToolbarState();
  updateDrawControls();
  applyInitialSyncBadge();
  syncDrawingStageSize();

  window.requestAnimationFrame(() => {
    if (destroyed) return;
    card.classList.add('is-open');
    syncDrawingStageSize();
    editor.commands.focus();
  });

  return {
    cardEl: card,
    updateAnchorPosition(fallbackPos) {
      applyPosition(userPosition || fallbackPos);
    },
    destroy() {
      destroyed = true;
      if (autosaveTimer !== null) {
        window.clearTimeout(autosaveTimer);
        autosaveTimer = null;
      }
      if (savedFadeTimer !== null) {
        window.clearTimeout(savedFadeTimer);
        savedFadeTimer = null;
      }
      resizeObserver.disconnect();
      editor.destroy();
      card.remove();
    },
  };
}
