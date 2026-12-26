import {
  hasDrawingStrokes,
  strokeToSvgPath,
  getStrokeOpacity,
  getTightViewBox,
} from '../drawing.js';

export default function DrawingView({ drawing, className = '', label = 'Saved drawing' }) {
  if (!hasDrawingStrokes(drawing)) return null;

  const box = getTightViewBox(drawing, 12);

  return (
    <div className={`drawing-view ${className}`} role="img" aria-label={label}>
      <svg
        viewBox={`${box.minX} ${box.minY} ${box.width} ${box.height}`}
        preserveAspectRatio="xMidYMid meet"
        className="drawing-svg"
      >
        {drawing.strokes.map((stroke, idx) => {
          const opacity = getStrokeOpacity(stroke);
          return (
            <path
              key={stroke.id || idx}
              d={strokeToSvgPath(stroke)}
              fill={stroke.color || '#2B2A27'}
              fillOpacity={opacity < 1 ? opacity : undefined}
            />
          );
        })}
      </svg>
    </div>
  );
}
