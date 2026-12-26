import jwt from 'jsonwebtoken';

export function signToken(userId, jwtSecret) {
  return jwt.sign({ sub: String(userId) }, jwtSecret, { expiresIn: '7d' });
}

export function createAuthMiddleware(getJwtSecret) {
  return function requireAuth(req, res, next) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      return res.status(401).json({ error: 'Authentication required.' });
    }

    try {
      const payload = jwt.verify(token, getJwtSecret());
      if (!payload || !payload.sub) {
        return res.status(401).json({ error: 'Invalid authentication token.' });
      }
      req.user = { id: String(payload.sub) };
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired authentication token.' });
    }
  };
}
