import { getStroke } from 'perfect-freehand';

export function hasDrawingStrokes(drawing) {
  return Boolean(drawing && Array.isArray(drawing.strokes) && drawing.strokes.length > 0);
}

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

/**
 * Compute a tight bounding box around the strokes so drawings render cleanly
 * inside dashboard cards and the editor preview without clipping or distortion.
 */
export function getTightViewBox(drawing, padding = 12) {
  if (!hasDrawingStrokes(drawing)) {
    return { minX: 0, minY: 0, width: 260, height: 140 };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const stroke of drawing.strokes) {
    if (!Array.isArray(stroke.points)) continue;
    const pad = stroke.tool === 'highlighter' ? stroke.size * 1.4 : stroke.size * 0.7;
    for (const pt of stroke.points) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      if (pt[0] - pad < minX) minX = pt[0] - pad;
      if (pt[1] - pad < minY) minY = pt[1] - pad;
      if (pt[0] + pad > maxX) maxX = pt[0] + pad;
      if (pt[1] + pad > maxY) maxY = pt[1] + pad;
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, width: 260, height: 140 };
  }

  const width = Math.max(40, maxX - minX + padding * 2);
  const height = Math.max(40, maxY - minY + padding * 2);

  return {
    minX: Math.floor(minX - padding),
    minY: Math.floor(minY - padding),
    width: Math.ceil(width),
    height: Math.ceil(height),
  };
}
