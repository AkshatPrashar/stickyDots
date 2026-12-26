export function notFoundHandler(_req, res) {
  return res.status(404).json({ error: 'Route not found.' });
}

export function errorHandler(err, _req, res, _next) {
  if (err?.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request payload is too large.' });
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON request body.' });
  }

  if (err?.name === 'CastError') {
    return res.status(400).json({ error: 'Invalid identifier format.' });
  }

  if (err?.name === 'ValidationError') {
    return res.status(400).json({ error: 'Invalid input data.' });
  }

  if (err?.message === 'Not allowed by CORS') {
    return res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
  }

  // Log internally for developers, return a generic message to clients.
  console.error('[StickyDot Server Error]', err?.message || err);
  return res.status(500).json({ error: 'Internal server error.' });
}
