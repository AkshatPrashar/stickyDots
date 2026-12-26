import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { User } from '../models/User.js';
import { signToken } from '../middleware/auth.js';
import { validateRegisterInput, validateLoginInput } from '../utils/validation.js';

function formatUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    createdAt: user.createdAt,
  };
}

export function createAuthRouter({ requireAuth, getJwtSecret, authRateLimitMax = 20 }) {
  const router = Router();

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: authRateLimitMax,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' },
  });

  // POST /api/auth/register
  router.post('/register', authLimiter, async (req, res, next) => {
    try {
      const { value, error } = validateRegisterInput(req.body);
      if (error) {
        return res.status(400).json({ error });
      }

      const existing = await User.findOne({ email: value.email });
      if (existing) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }

      const hashedPassword = await bcrypt.hash(value.password, 10);
      const user = await User.create({
        name: value.name,
        email: value.email,
        password: hashedPassword,
      });

      const token = signToken(user._id, getJwtSecret());
      return res.status(201).json({ token, user: formatUser(user) });
    } catch (err) {
      if (err?.code === 11000) {
        return res.status(409).json({ error: 'An account with this email already exists.' });
      }
      return next(err);
    }
  });

  // POST /api/auth/login
  router.post('/login', authLimiter, async (req, res, next) => {
    try {
      const { value, error } = validateLoginInput(req.body);
      if (error) {
        return res.status(400).json({ error });
      }

      const user = await User.findOne({ email: value.email }).select('+password');
      if (!user) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const matches = await bcrypt.compare(value.password, user.password);
      if (!matches) {
        return res.status(401).json({ error: 'Invalid email or password.' });
      }

      const token = signToken(user._id, getJwtSecret());
      return res.json({ token, user: formatUser(user) });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/auth/me
  router.get('/me', requireAuth, async (req, res, next) => {
    try {
      const user = await User.findById(req.user.id);
      if (!user) {
        return res.status(404).json({ error: 'User not found.' });
      }
      return res.json({ user: formatUser(user) });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
