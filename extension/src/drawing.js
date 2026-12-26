import { getStroke } from 'perfect-freehand';

export function createEmptyDrawing() {
  return { version: 1, strokes: [] };
}

function roundCoord(value) {
  return Math.round(Number(value) * 10) / 10;
}

function roundPressure(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0.5;
  return Math.round(Math.min(1, Math.max(0.05, num)) * 100) / 100;
}

function cloneStroke(stroke) {
  return {
    id: stroke.id,
    tool: stroke.tool === 'highlighter' ? 'highlighter' : 'pen',
    color: stroke.color || '#1f2937',
    size: Number(stroke.size) || 6,
    simulatePressure: stroke.simulatePressure !== false,
    points: stroke.points.map((pt) => [pt[0], pt[1], pt[2] ?? 0.5]),
  };
}

export function createStrokePoint(x, y, pressure = 0.5) {
  return [roundCoord(x), roundCoord(y), roundPressure(pressure)];
}

/**
 * Safely normalize a drawing loaded from storage or legacy notes.
 * Returns { version: 1, strokes: [...] } so missing drawings never crash.
 */
export function normalizeDrawing(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.strokes)) {
    return createEmptyDrawing();
  }

  const strokes = [];
  for (const stroke of raw.strokes) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) {
      continue;
    }

    const points = [];
    for (const pt of stroke.points) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      points.push([roundCoord(x), roundCoord(y), roundPressure(pt[2] ?? 0.5)]);
    }

    if (points.length === 0) continue;

    const tool = stroke.tool === 'highlighter' ? 'highlighter' : 'pen';
    const size = Number(stroke.size);
    strokes.push({
      id: typeof stroke.id === 'string' && stroke.id ? stroke.id : `s-${strokes.length + 1}`,
      tool,
      color: typeof stroke.color === 'string' && stroke.color ? stroke.color : '#1f2937',
      size: Number.isFinite(size) && size > 0 ? Math.min(size, 40) : 6,
      simulatePressure: stroke.simulatePressure !== false,
      points,
    });
  }

  return { version: 1, strokes };
}

export function hasDrawingStrokes(drawing) {
  return Boolean(drawing && Array.isArray(drawing.strokes) && drawing.strokes.length > 0);
}

/**
 * Convert perfect-freehand polygon outline points into a smooth SVG path.
 */
function getSvgPathFromPoints(outlinePoints) {
  if (!outlinePoints.length) return '';

  const max = outlinePoints.length - 1;
  if (max === 0) {
    const [x, y] = outlinePoints[0];
    return `M ${x.toFixed(1)} ${y.toFixed(1)} Z`;
  }

  const d = outlinePoints.reduce(
    (acc, [x0, y0], i, arr) => {
      if (i === max) return acc;
      const [x1, y1] = arr[i + 1];
      acc.push(x0.toFixed(1), y0.toFixed(1), ((x0 + x1) / 2).toFixed(1), ((y0 + y1) / 2).toFixed(1));
      return acc;
    },
    ['M', outlinePoints[0][0].toFixed(1), outlinePoints[0][1].toFixed(1), 'Q']
  );

  d.push('Z');
  return d.join(' ');
}

export function strokeToSvgPath(stroke) {
  const isHighlighter = stroke.tool === 'highlighter';
  const outline = getStroke(stroke.points, {
    size: isHighlighter ? stroke.size * 2.6 : stroke.size,
    thinning: isHighlighter ? 0 : 0.5,
    smoothing: isHighlighter ? 0.6 : 0.5,
    streamline: isHighlighter ? 0.6 : 0.5,
    simulatePressure: isHighlighter ? false : stroke.simulatePressure !== false,
    start: { cap: true, taper: 0 },
    end: { cap: true, taper: 0 },
  });

  return getSvgPathFromPoints(outline);
}

export function getStrokeOpacity(stroke) {
  return stroke.tool === 'highlighter' ? 0.35 : 1;
}

export function getDrawingBounds(drawing) {
  let maxX = 0;
  let maxY = 0;
  if (!hasDrawingStrokes(drawing)) return { maxX, maxY };

  for (const stroke of drawing.strokes) {
    const pad = stroke.tool === 'highlighter' ? stroke.size * 1.5 : stroke.size;
    for (const pt of stroke.points) {
      if (pt[0] + pad > maxX) maxX = pt[0] + pad;
      if (pt[1] + pad > maxY) maxY = pt[1] + pad;
    }
  }
  return { maxX: Math.ceil(maxX + 16), maxY: Math.ceil(maxY + 16) };
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.hypot(px - x1, py - y1);
  }
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Find the topmost stroke touched by (x, y) so the eraser removes a whole stroke.
 */
export function findStrokeIndexAtPoint(drawing, x, y, extraRadius = 6) {
  if (!hasDrawingStrokes(drawing)) return -1;

  for (let i = drawing.strokes.length - 1; i >= 0; i -= 1) {
    const stroke = drawing.strokes[i];
    const visualRadius =
      (stroke.tool === 'highlighter' ? stroke.size * 1.3 : stroke.size / 2) +
      extraRadius;
    const pts = stroke.points;

    if (pts.length === 1) {
      if (Math.hypot(x - pts[0][0], y - pts[0][1]) <= visualRadius) {
        return i;
      }
      continue;
    }

    for (let j = 0; j < pts.length - 1; j += 1) {
      const d = distToSegment(
        x,
        y,
        pts[j][0],
        pts[j][1],
        pts[j + 1][0],
        pts[j + 1][1]
      );
      if (d <= visualRadius) {
        return i;
      }
    }
  }

  return -1;
}

/**
 * Pure undo/redo state manager for vector drawings.
 */
export function createDrawingHistory(initialDrawing) {
  let current = normalizeDrawing(initialDrawing);
  const undoStack = [];
  const redoStack = [];

  function snapshot(drawing) {
    return {
      version: 1,
      strokes: drawing.strokes.map(cloneStroke),
    };
  }

  return {
    get() {
      return snapshot(current);
    },
    pushStroke(stroke) {
      undoStack.push(snapshot(current));
      redoStack.length = 0;
      current = {
        version: 1,
        strokes: [...current.strokes, cloneStroke(stroke)],
      };
      return snapshot(current);
    },
    eraseAt(x, y, extraRadius = 6) {
      const idx = findStrokeIndexAtPoint(current, x, y, extraRadius);
      if (idx === -1) return null;
      undoStack.push(snapshot(current));
      redoStack.length = 0;
      const nextStrokes = current.strokes.slice();
      nextStrokes.splice(idx, 1);
      current = { version: 1, strokes: nextStrokes };
      return snapshot(current);
    },
    clear() {
      if (current.strokes.length === 0) return null;
      undoStack.push(snapshot(current));
      redoStack.length = 0;
      current = createEmptyDrawing();
      return snapshot(current);
    },
    undo() {
      if (undoStack.length === 0) return null;
      redoStack.push(snapshot(current));
      current = undoStack.pop();
      return snapshot(current);
    },
    redo() {
      if (redoStack.length === 0) return null;
      undoStack.push(snapshot(current));
      current = redoStack.pop();
      return snapshot(current);
    },
    canUndo() {
      return undoStack.length > 0;
    },
    canRedo() {
      return redoStack.length > 0;
    },
  };
}

/**
 * Build a crisp SVG data-URI cursor matching the active tool, colour, and size.
 */
export function buildToolCursor({ tool, color, size }) {
  const isEraser = tool === 'eraser';
  const isHighlighter = tool === 'highlighter';
  const diameter = isEraser
    ? Math.max(16, size * 2)
    : isHighlighter
      ? Math.max(12, Math.round(size * 2.2))
      : Math.max(6, size + 2);
  const canvasSize = Math.min(48, Math.max(16, diameter + 6));
  const half = canvasSize / 2;
  const radius = Math.max(2, Math.min(half - 2, diameter / 2));

  let circleSvg;
  if (isEraser) {
    circleSvg = `<circle cx="${half}" cy="${half}" r="${radius}" fill="rgba(255,255,255,0.65)" stroke="#374151" stroke-width="1.5" stroke-dasharray="3 2"/>`;
  } else if (isHighlighter) {
    circleSvg = `<circle cx="${half}" cy="${half}" r="${radius}" fill="${color}" fill-opacity="0.35" stroke="${color}" stroke-width="1"/>`;
  } else {
    circleSvg = `<circle cx="${half}" cy="${half}" r="${radius}" fill="${color}" stroke="#ffffff" stroke-width="1.2"/>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${canvasSize}" height="${canvasSize}" viewBox="0 0 ${canvasSize} ${canvasSize}">${circleSvg}</svg>`;
  const encoded = encodeURIComponent(svg);
  return `url("data:image/svg+xml,${encoded}") ${Math.round(half)} ${Math.round(half)}, crosshair`;
}

/**
 * Render all strokes into an SVG element (vector, crisp at any DPR/zoom).
 */
export function renderDrawingToSvg(svgEl, drawing, stageWidth, stageHeight) {
  const bounds = getDrawingBounds(drawing);
  const width = Math.max(1, Math.ceil(Math.max(stageWidth, bounds.maxX)));
  const height = Math.max(1, Math.ceil(Math.max(stageHeight, bounds.maxY)));

  svgEl.setAttribute('width', String(width));
  svgEl.setAttribute('height', String(height));
  svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);

  while (svgEl.firstChild) {
    svgEl.removeChild(svgEl.firstChild);
  }

  if (!hasDrawingStrokes(drawing)) return;

  const SVG_NS = 'http://www.w3.org/2000/svg';
  for (const stroke of drawing.strokes) {
    const pathEl = svgEl.ownerDocument.createElementNS(SVG_NS, 'path');
    pathEl.setAttribute('d', strokeToSvgPath(stroke));
    pathEl.setAttribute('fill', stroke.color);
    const opacity = getStrokeOpacity(stroke);
    if (opacity < 1) {
      pathEl.setAttribute('fill-opacity', String(opacity));
    }
    svgEl.appendChild(pathEl);
  }
}
