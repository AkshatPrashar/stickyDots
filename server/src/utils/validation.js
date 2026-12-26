import {
  ALLOWED_PAPER_COLOR_SET,
  DEFAULT_BACKGROUND_COLOR,
  DEFAULT_NOTE_SIZE,
  MIN_NOTE_SIZE,
  MAX_NOTE_SIZE,
  LIMITS,
  createEmptyTipTapDoc,
  createEmptyDrawing,
} from './constants.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HEX_COLOR_REGEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function escapeRegex(text) {
  return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

export function hasDrawingStrokes(drawing) {
  return Boolean(drawing && Array.isArray(drawing.strokes) && drawing.strokes.length > 0);
}

export function validateRegisterInput(body) {
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!name || name.length > LIMITS.maxNameLength) {
    return { error: `Name is required (max ${LIMITS.maxNameLength} characters).` };
  }
  if (!email || email.length > LIMITS.maxEmailLength || !EMAIL_REGEX.test(email)) {
    return { error: 'Please provide a valid email address.' };
  }
  if (password.length < LIMITS.minPasswordLength || password.length > LIMITS.maxPasswordLength) {
    return {
      error: `Password must be between ${LIMITS.minPasswordLength} and ${LIMITS.maxPasswordLength} characters.`,
    };
  }

  return { value: { name, email, password } };
}

export function validateLoginInput(body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!email || !EMAIL_REGEX.test(email) || !password) {
    return { error: 'Email and password are required.' };
  }
  return { value: { email, password } };
}

export function validateDrawing(raw) {
  if (raw === undefined || raw === null) {
    return { value: createEmptyDrawing() };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Drawing must be an object with a strokes array.' };
  }
  if (!Array.isArray(raw.strokes)) {
    return { error: 'Drawing.strokes must be an array.' };
  }
  if (raw.strokes.length > LIMITS.maxStrokes) {
    return { error: `Drawing cannot have more than ${LIMITS.maxStrokes} strokes.` };
  }

  let totalPoints = 0;
  const strokes = [];

  for (let i = 0; i < raw.strokes.length; i += 1) {
    const stroke = raw.strokes[i];
    if (!stroke || typeof stroke !== 'object') {
      return { error: `Stroke at index ${i} must be an object.` };
    }
    if (stroke.tool !== 'pen' && stroke.tool !== 'highlighter') {
      return { error: `Stroke at index ${i} has invalid tool (must be pen or highlighter).` };
    }
    if (typeof stroke.color !== 'string' || !HEX_COLOR_REGEX.test(stroke.color.trim())) {
      return { error: `Stroke at index ${i} must have a valid hex colour.` };
    }
    const size = Number(stroke.size);
    if (!Number.isFinite(size) || size <= 0 || size > LIMITS.maxStrokeSize) {
      return {
        error: `Stroke at index ${i} size must be between 1 and ${LIMITS.maxStrokeSize}.`,
      };
    }
    if (!Array.isArray(stroke.points) || stroke.points.length === 0) {
      return { error: `Stroke at index ${i} must include at least one point.` };
    }
    if (stroke.points.length > LIMITS.maxPointsPerStroke) {
      return {
        error: `Stroke at index ${i} exceeds max ${LIMITS.maxPointsPerStroke} points.`,
      };
    }

    totalPoints += stroke.points.length;
    if (totalPoints > LIMITS.maxTotalPoints) {
      return { error: `Drawing exceeds max ${LIMITS.maxTotalPoints} total points.` };
    }

    const points = [];
    for (const pt of stroke.points) {
      if (!Array.isArray(pt) || pt.length < 2 || pt.length > 3) {
        return { error: `Stroke at index ${i} contains an invalid point.` };
      }
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      const pressure = pt.length === 3 ? Number(pt[2]) : 0.5;
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(pressure) ||
        Math.abs(x) > 10000 ||
        Math.abs(y) > 10000 ||
        pressure < 0 ||
        pressure > 1
      ) {
        return { error: `Stroke at index ${i} contains out-of-range coordinates or pressure.` };
      }
      points.push([
        Math.round(x * 10) / 10,
        Math.round(y * 10) / 10,
        Math.round(pressure * 100) / 100,
      ]);
    }

    strokes.push({
      id:
        typeof stroke.id === 'string' && stroke.id.trim().length > 0
          ? stroke.id.trim().slice(0, 80)
          : `stroke-${i + 1}`,
      tool: stroke.tool,
      color: stroke.color.trim(),
      size,
      simulatePressure: stroke.simulatePressure !== false,
      points,
    });
  }

  return { value: { version: 1, strokes } };
}

export function validateTipTapContent(raw) {
  if (raw === undefined || raw === null) {
    return { value: createEmptyTipTapDoc() };
  }
  if (typeof raw !== 'object' || Array.isArray(raw) || raw.type !== 'doc') {
    return { error: 'Content must be a valid TipTap JSON document object.' };
  }

  let serialized;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return { error: 'Content must be serializable JSON.' };
  }

  if (Buffer.byteLength(serialized, 'utf8') > LIMITS.maxTipTapBytes) {
    return { error: 'Note content is too large.' };
  }

  return { value: raw };
}

export function validateBackgroundColor(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { value: DEFAULT_BACKGROUND_COLOR };
  }
  if (typeof raw !== 'string') {
    return { error: 'backgroundColor must be a hex colour string.' };
  }
  const upper = raw.trim().toUpperCase();
  if (!ALLOWED_PAPER_COLOR_SET.has(upper)) {
    return {
      error: `backgroundColor must be one of the 6 paper colours: ${Array.from(ALLOWED_PAPER_COLOR_SET).join(', ')}.`,
    };
  }
  return { value: upper };
}

export function validatePosition(raw) {
  if (raw === undefined || raw === null) {
    return { value: null };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Position must be an object with numeric x and y.' };
  }
  const x = Number(raw.x);
  const y = Number(raw.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 10000 || Math.abs(y) > 10000) {
    return { error: 'Position x and y must be finite numbers.' };
  }
  return { value: { x: Math.round(x), y: Math.round(y) } };
}

export function validateSize(raw) {
  if (raw === undefined || raw === null) {
    return { value: { ...DEFAULT_NOTE_SIZE } };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'Size must be an object with numeric width and height.' };
  }
  const width = Number(raw.width);
  const height = Number(raw.height);
  if (!Number.isFinite(width) || !Number.isFinite(height)) {
    return { error: 'Size width and height must be finite numbers.' };
  }
  const clampedW = Math.min(MAX_NOTE_SIZE.width, Math.max(MIN_NOTE_SIZE.width, Math.round(width)));
  const clampedH = Math.min(MAX_NOTE_SIZE.height, Math.max(MIN_NOTE_SIZE.height, Math.round(height)));
  return { value: { width: clampedW, height: clampedH } };
}

export function isValidHttpUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
