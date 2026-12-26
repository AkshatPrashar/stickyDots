import { useState } from 'react';
import { getNoteTheme, getSafeHttpUrl, formatShortDate } from '../constants.js';
import { extractPlainTextFromDoc } from '../tiptapExtensions.js';
import { hasDrawingStrokes } from '../drawing.js';
import TipTapContent from './TipTapContent.jsx';
import DrawingView from './DrawingView.jsx';
import Icon from './Icons.jsx';

export default function NoteCard({ note, onEdit, onDelete }) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const theme = getNoteTheme(note.backgroundColor);
  const safeUrl = getSafeHttpUrl(note.url);
  const hasText = Boolean(
    (note.plainText && note.plainText.trim()) ||
      extractPlainTextFromDoc(note.content).trim()
  );
  const hasDrawing = hasDrawingStrokes(note.drawing);
  const isDrawingOnly = hasDrawing && !hasText;

  let displayHostname = '';
  if (safeUrl) {
    try {
      displayHostname = new URL(safeUrl).hostname.replace(/^www\./, '');
    } catch {
      displayHostname = '';
    }
  }

  async function handleConfirmDelete() {
    setDeleting(true);
    try {
      await onDelete(note.id);
    } finally {
      setDeleting(false);
      setConfirmingDelete(false);
    }
  }

  return (
    <article
      className="note-card"
      style={{ backgroundColor: theme.bg }}
      aria-label={note.pageTitle || 'Sticky note'}
    >
      <div className="note-card-top">
        <span
          className="paper-dot"
          style={{ backgroundColor: theme.dot }}
          title={theme.label}
          aria-label={`${theme.label} note`}
        />
        <div className="note-card-actions">
          <button
            type="button"
            className="icon-btn"
            title="Edit note"
            aria-label="Edit note"
            onClick={() => onEdit(note)}
          >
            <Icon name="pencil" size={16} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn-danger"
            title="Delete note"
            aria-label="Delete note"
            onClick={() => setConfirmingDelete((prev) => !prev)}
          >
            <Icon name="trash" size={16} />
          </button>
        </div>
      </div>

      <div className="note-card-body" onClick={() => onEdit(note)}>
        {hasText && <TipTapContent content={note.content} />}

        {hasDrawing && (
          <DrawingView
            drawing={note.drawing}
            className={isDrawingOnly ? 'drawing-view-solo' : 'drawing-view-inline'}
            label={isDrawingOnly ? 'Drawing note' : 'Drawing attached to note'}
          />
        )}
      </div>

      {note.selectedText && (
        <p className="note-quote" title={note.selectedText}>
          “{note.selectedText}”
        </p>
      )}

      <footer className="note-card-footer">
        <div className="note-meta">
          <span className="note-page-title" title={note.pageTitle || displayHostname}>
            {note.pageTitle || displayHostname || 'Saved page'}
          </span>
          <span className="note-date">{formatShortDate(note.updatedAt || note.createdAt)}</span>
        </div>

        {safeUrl && (
          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="open-page-link"
            title={`Open ${displayHostname || 'original page'}`}
          >
            <span>Open page</span>
            <Icon name="externalLink" size={13} />
          </a>
        )}
      </footer>

      {confirmingDelete && (
        <div className="delete-confirm-bar" role="alertdialog" aria-label="Confirm delete">
          <span>Delete this note?</span>
          <div className="confirm-actions">
            <button
              type="button"
              className="mini-btn"
              onClick={() => setConfirmingDelete(false)}
              disabled={deleting}
            >
              Cancel
            </button>
            <button
              type="button"
              className="mini-btn mini-btn-danger"
              onClick={handleConfirmDelete}
              disabled={deleting}
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </div>
      )}
    </article>
  );
}
