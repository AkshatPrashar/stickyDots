import express from 'express';
import cors from 'cors';
import { isDbConnected } from './config/db.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { notFoundHandler, errorHandler } from './middleware/errorHandler.js';
import { createAuthRouter } from './routes/auth.js';
import { createNotesRouter } from './routes/notes.js';

export function createApp({
  clientUrl = process.env.CLIENT_URL || 'http://localhost:5173',
  jwtSecret = process.env.JWT_SECRET,
  authRateLimitMax = 20,
} = {}) {
  const app = express();

  const allowedOrigins = clientUrl
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, callback) {
        // Allow requests with no Origin header (curl, server tests, Postman).
        if (!origin) return callback(null, true);
        // Allow Chrome extension background service worker requests.
        if (origin.startsWith('chrome-extension://')) return callback(null, true);
        if (allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new Error('Not allowed by CORS'));
      },
      credentials: true,
    })
  );

  // Sensible size limit to accept rich TipTap JSON and vector drawings safely.
  app.use(express.json({ limit: '1mb' }));

  const getJwtSecret = () => {
    if (!jwtSecret) {
      throw new Error('JWT_SECRET is not configured.');
    }
    return jwtSecret;
  };

  const requireAuth = createAuthMiddleware(getJwtSecret);

  // GET /api/health — reports whether MongoDB is connected.
  app.get('/api/health', (_req, res) => {
    const dbConnected = isDbConnected();
    return res.status(dbConnected ? 200 : 503).json({
      ok: dbConnected,
      dbConnected,
      status: dbConnected ? 'connected' : 'disconnected',
    });
  });

  app.use('/api/auth', createAuthRouter({ requireAuth, getJwtSecret, authRateLimitMax }));
  app.use('/api/notes', createNotesRouter({ requireAuth }));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
