import { Router } from 'express';
import mongoose from 'mongoose';
import { Note } from '../models/Note.js';
import { normalizeUrl } from '../utils/url.js';
import { PAPER_COLORS, LIMITS } from '../utils/constants.js';
import {
  escapeRegex,
  extractPlainTextFromDoc,
  hasDrawingStrokes,
  isValidHttpUrl,
  validateBackgroundColor,
  validateDrawing,
  validatePosition,
  validateSize,
  validateTipTapContent,
} from '../utils/validation.js';

function isValidObjectId(id) {
  return mongoose.Types.ObjectId.isValid(id);
}

function resolveColorFilter(rawColor) {
  if (!rawColor || typeof rawColor !== 'string') return null;
  const trimmed = rawColor.trim();
  const byName = PAPER_COLORS.find((c) => c.id === trimmed.toLowerCase());
  if (byName) return byName.bg;
  return trimmed.toUpperCase();
}

function formatNote(note) {
  return {
    id: String(note._id),
    userId: String(note.userId),
    clientId: note.clientId,
    url: note.url,
    pageTitle: note.pageTitle,
    selectedText: note.selectedText,
    prefix: note.prefix,
    suffix: note.suffix,
    content: note.content,
    plainText: note.plainText,
    drawing: note.drawing,
    backgroundColor: note.backgroundColor,
    position: note.position,
    size: note.size,
    createdAt: note.createdAt,
    updatedAt: note.updatedAt,
  };
}

export function createNotesRouter({ requireAuth }) {
  const router = Router();

  // Every note route requires a valid JWT and only accesses the signed-in user's notes.
  router.use(requireAuth);

  // POST /api/notes — create a note (idempotent by userId + clientId)
  router.post('/', async (req, res, next) => {
    try {
      const body = req.body || {};

      const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
      if (!clientId || clientId.length > LIMITS.maxClientIdLength) {
        return res.status(400).json({ error: 'A valid clientId is required.' });
      }

      // If this create request is a retry, return the existing note instead of duplicating.
      const existing = await Note.findOne({ userId: req.user.id, clientId });
      if (existing) {
        return res.status(200).json({ note: formatNote(existing), duplicate: true });
      }

      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      if (!rawUrl || rawUrl.length > LIMITS.maxUrlLength || !isValidHttpUrl(rawUrl)) {
        return res.status(400).json({ error: 'A valid http or https URL is required.' });
      }
      const url = normalizeUrl(rawUrl);

      const pageTitle =
        typeof body.pageTitle === 'string' ? body.pageTitle.trim().slice(0, LIMITS.maxTitleLength) : '';
      const selectedText =
        typeof body.selectedText === 'string'
          ? body.selectedText.trim().slice(0, LIMITS.maxSelectedTextLength)
          : '';
      const prefix =
        typeof body.prefix === 'string' ? body.prefix.slice(0, LIMITS.maxContextLength) : '';
      const suffix =
        typeof body.suffix === 'string' ? body.suffix.slice(0, LIMITS.maxContextLength) : '';

      const contentCheck = validateTipTapContent(body.content);
      if (contentCheck.error) return res.status(400).json({ error: contentCheck.error });

      const drawingCheck = validateDrawing(body.drawing);
      if (drawingCheck.error) return res.status(400).json({ error: drawingCheck.error });

      const colorCheck = validateBackgroundColor(body.backgroundColor);
      if (colorCheck.error) return res.status(400).json({ error: colorCheck.error });

      const positionCheck = validatePosition(body.position);
      if (positionCheck.error) return res.status(400).json({ error: positionCheck.error });

      const sizeCheck = validateSize(body.size);
      if (sizeCheck.error) return res.status(400).json({ error: sizeCheck.error });

      const derivedPlainText = extractPlainTextFromDoc(contentCheck.value);
      const plainText = (derivedPlainText || (typeof body.plainText === 'string' ? body.plainText : ''))
        .slice(0, LIMITS.maxPlainTextLength);

      // Allow notes that contain only a drawing (empty text is fine if drawing has strokes).
      if (!plainText.trim() && !hasDrawingStrokes(drawingCheck.value)) {
        return res.status(400).json({ error: 'Note must contain text or a drawing.' });
      }

      const note = await Note.create({
        userId: req.user.id,
        clientId,
        url,
        pageTitle,
        selectedText,
        prefix,
        suffix,
        content: contentCheck.value,
        plainText,
        drawing: drawingCheck.value,
        backgroundColor: colorCheck.value,
        position: positionCheck.value,
        size: sizeCheck.value,
      });

      return res.status(201).json({ note: formatNote(note), duplicate: false });
    } catch (err) {
      // Handle race condition when two identical retries arrive at the exact same moment.
      if (err?.code === 11000) {
        const existing = await Note.findOne({
          userId: req.user.id,
          clientId: String(req.body?.clientId || '').trim(),
        });
        if (existing) {
          return res.status(200).json({ note: formatNote(existing), duplicate: true });
        }
      }
      return next(err);
    }
  });

  // GET /api/notes — list current user's notes with url, color, search, and sort filters
  router.get('/', async (req, res, next) => {
    try {
      const filter = { userId: req.user.id };

      if (typeof req.query.url === 'string' && req.query.url.trim()) {
        filter.url = normalizeUrl(req.query.url);
      }

      const rawColor = req.query.color || req.query.backgroundColor;
      if (typeof rawColor === 'string' && rawColor.trim()) {
        const resolvedColor = resolveColorFilter(rawColor);
        if (resolvedColor) {
          filter.backgroundColor = new RegExp(`^${escapeRegex(resolvedColor)}$`, 'i');
        }
      }

      const rawSearch = req.query.search || req.query.q;
      if (typeof rawSearch === 'string' && rawSearch.trim()) {
        const term = rawSearch.trim().slice(0, LIMITS.maxSearchLength);
        const safeRegex = new RegExp(escapeRegex(term), 'i');
        filter.$or = [
          { plainText: safeRegex },
          { selectedText: safeRegex },
          { pageTitle: safeRegex },
        ];
      }

      const sortOrder = req.query.sort === 'oldest' ? 1 : -1;
      const notes = await Note.find(filter).sort({ createdAt: sortOrder });

      return res.json({ notes: notes.map(formatNote) });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/notes/:id — fetch one note owned by the current user
  router.get('/:id', async (req, res, next) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ error: 'Invalid note ID.' });
      }

      const note = await Note.findOne({ _id: req.params.id, userId: req.user.id });
      if (!note) {
        return res.status(404).json({ error: 'Note not found.' });
      }
      return res.json({ note: formatNote(note) });
    } catch (err) {
      return next(err);
    }
  });

  // PUT / PATCH /api/notes/:id — update a note owned by the current user
  async function updateNoteHandler(req, res, next) {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ error: 'Invalid note ID.' });
      }

      const note = await Note.findOne({ _id: req.params.id, userId: req.user.id });
      if (!note) {
        return res.status(404).json({ error: 'Note not found.' });
      }

      const body = req.body || {};

      // Last-write-wins: if the server already has a newer edit, keep the server copy.
      const rawClientUpdatedAt = body.clientUpdatedAt || body.updatedAt;
      if (rawClientUpdatedAt) {
        const clientDate = new Date(rawClientUpdatedAt);
        if (
          !Number.isNaN(clientDate.getTime()) &&
          note.updatedAt &&
          note.updatedAt.getTime() > clientDate.getTime()
        ) {
          return res.json({
            note: formatNote(note),
            conflict: true,
            kept: 'server',
          });
        }
      }

      if (body.url !== undefined) {
        const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
        if (!rawUrl || rawUrl.length > LIMITS.maxUrlLength || !isValidHttpUrl(rawUrl)) {
          return res.status(400).json({ error: 'A valid http or https URL is required.' });
        }
        note.url = normalizeUrl(rawUrl);
      }

      if (body.pageTitle !== undefined) {
        note.pageTitle =
          typeof body.pageTitle === 'string' ? body.pageTitle.trim().slice(0, LIMITS.maxTitleLength) : '';
      }

      if (body.selectedText !== undefined) {
        note.selectedText =
          typeof body.selectedText === 'string'
            ? body.selectedText.trim().slice(0, LIMITS.maxSelectedTextLength)
            : '';
      }

      if (body.prefix !== undefined) {
        note.prefix =
          typeof body.prefix === 'string' ? body.prefix.slice(0, LIMITS.maxContextLength) : '';
      }

      if (body.suffix !== undefined) {
        note.suffix =
          typeof body.suffix === 'string' ? body.suffix.slice(0, LIMITS.maxContextLength) : '';
      }

      if (body.content !== undefined) {
        const contentCheck = validateTipTapContent(body.content);
        if (contentCheck.error) return res.status(400).json({ error: contentCheck.error });
        note.content = contentCheck.value;
        note.plainText = extractPlainTextFromDoc(contentCheck.value).slice(
          0,
          LIMITS.maxPlainTextLength
        );
      } else if (body.plainText !== undefined) {
        if (typeof body.plainText !== 'string') {
          return res.status(400).json({ error: 'plainText must be a string.' });
        }
        note.plainText = body.plainText.slice(0, LIMITS.maxPlainTextLength);
      }

      if (body.drawing !== undefined) {
        const drawingCheck = validateDrawing(body.drawing);
        if (drawingCheck.error) return res.status(400).json({ error: drawingCheck.error });
        note.drawing = drawingCheck.value;
      }

      if (body.backgroundColor !== undefined) {
        const colorCheck = validateBackgroundColor(body.backgroundColor);
        if (colorCheck.error) return res.status(400).json({ error: colorCheck.error });
        note.backgroundColor = colorCheck.value;
      }

      if (body.position !== undefined) {
        const positionCheck = validatePosition(body.position);
        if (positionCheck.error) return res.status(400).json({ error: positionCheck.error });
        note.position = positionCheck.value;
      }

      if (body.size !== undefined) {
        const sizeCheck = validateSize(body.size);
        if (sizeCheck.error) return res.status(400).json({ error: sizeCheck.error });
        note.size = sizeCheck.value;
      }

      if (!String(note.plainText || '').trim() && !hasDrawingStrokes(note.drawing)) {
        return res.status(400).json({ error: 'Note must contain text or a drawing.' });
      }

      await note.save();
      return res.json({ note: formatNote(note) });
    } catch (err) {
      return next(err);
    }
  }

  router.put('/:id', updateNoteHandler);
  router.patch('/:id', updateNoteHandler);

  // DELETE /api/notes/:id — delete a note owned by the current user
  router.delete('/:id', async (req, res, next) => {
    try {
      if (!isValidObjectId(req.params.id)) {
        return res.status(400).json({ error: 'Invalid note ID.' });
      }

      const deleted = await Note.findOneAndDelete({
        _id: req.params.id,
        userId: req.user.id,
      });
      if (!deleted) {
        return res.status(404).json({ error: 'Note not found.' });
      }

      return res.json({ ok: true, id: String(deleted._id) });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
