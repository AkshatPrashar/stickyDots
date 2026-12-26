import { useCallback, useEffect, useState } from 'react';
import { NOTE_COLORS } from '../constants.js';
import { fetchNotes, updateNote, deleteNote } from '../api.js';
import NoteCard from '../components/NoteCard.jsx';
import NoteEditorModal from '../components/NoteEditorModal.jsx';
import Icon from '../components/Icons.jsx';

export default function Dashboard({ token, user, onSessionExpired, onLogout }) {
  const [notes, setNotes] = useState([]);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [colorFilter, setColorFilter] = useState('all');
  const [sortOrder, setSortOrder] = useState('newest');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offline, setOffline] = useState(false);
  const [editingNote, setEditingNote] = useState(null);

  // Small debounce so typing in search doesn't spam the API on every keystroke.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadNotes = useCallback(async () => {
    setLoading(true);
    setError('');
    setOffline(false);

    try {
      const data = await fetchNotes(token, {
        search: searchQuery,
        color: colorFilter,
        sort: sortOrder,
      });
      setNotes(Array.isArray(data.notes) ? data.notes : []);
    } catch (err) {
      if (err.authExpired) {
        onSessionExpired(err.message);
        return;
      }
      setOffline(Boolean(err.offline));
      setError(err.message || 'Could not load notes.');
    } finally {
      setLoading(false);
    }
  }, [token, searchQuery, colorFilter, sortOrder, onSessionExpired]);

  useEffect(() => {
    loadNotes();
  }, [loadNotes]);

  async function handleSaveNote(noteId, payload) {
    try {
      const data = await updateNote(token, noteId, payload);
      if (data?.note) {
        setNotes((prev) => prev.map((n) => (n.id === noteId ? data.note : n)));
      }
      return data;
    } catch (err) {
      if (err.authExpired) {
        onSessionExpired(err.message);
      }
      throw err;
    }
  }

  async function handleDeleteNote(noteId) {
    try {
      await deleteNote(token, noteId);
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
    } catch (err) {
      if (err.authExpired) {
        onSessionExpired(err.message);
        return;
      }
      setError(err.message || 'Could not delete note.');
    }
  }

  const hasFilters = Boolean(searchQuery.trim() || colorFilter !== 'all');

  return (
    <div className="dashboard">
      <header className="dash-header">
        <div className="brand-row">
          <span className="brand-dot" aria-hidden="true" />
          <h1 className="brand-title">StickyDot</h1>
        </div>

        <div className="dash-user">
          <span className="dash-user-name">{user?.name || user?.email}</span>
          <button
            type="button"
            className="btn btn-quiet btn-icon-text"
            onClick={onLogout}
            aria-label="Log out"
          >
            <Icon name="logOut" size={15} />
            <span>Log out</span>
          </button>
        </div>
      </header>

      <main className="dash-main">
        <section className="controls-bar" aria-label="Search and filter notes">
          <div className="search-wrap">
            <Icon name="search" size={16} />
            <input
              type="search"
              className="search-input"
              placeholder="Search notes, quotes, or page titles…"
              aria-label="Search notes"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>

          <div className="filter-group">
            <div className="color-filters" role="group" aria-label="Filter by colour">
              <button
                type="button"
                className={`filter-pill ${colorFilter === 'all' ? 'is-active' : ''}`}
                onClick={() => setColorFilter('all')}
              >
                All
              </button>
              {NOTE_COLORS.map((col) => (
                <button
                  key={col.id}
                  type="button"
                  className={`filter-swatch ${colorFilter === col.id ? 'is-active' : ''}`}
                  style={{ backgroundColor: col.bg, '--swatch-dot': col.dot }}
                  title={col.label}
                  aria-label={`Filter by ${col.label}`}
                  aria-pressed={colorFilter === col.id}
                  onClick={() => setColorFilter(col.id === colorFilter ? 'all' : col.id)}
                />
              ))}
            </div>

            <select
              className="sort-select"
              aria-label="Sort notes"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>
        </section>

        {loading ? (
          <div className="notes-grid" aria-busy="true" aria-label="Loading notes">
            {[0, 1, 2].map((idx) => (
              <div key={idx} className="skeleton-card" />
            ))}
          </div>
        ) : error ? (
          <div className="state-card" role="alert">
            <div className="state-icon">
              <Icon name={offline ? 'wifiOff' : 'refresh'} size={24} />
            </div>
            <h2>{offline ? 'Server is offline' : 'Could not load your notes'}</h2>
            <p>{error}</p>
            <button type="button" className="btn btn-primary" onClick={loadNotes}>
              Try again
            </button>
          </div>
        ) : notes.length === 0 ? (
          <div className="state-card">
            <h2>{hasFilters ? 'No matching notes' : 'No notes yet'}</h2>
            <p>
              {hasFilters
                ? 'Try clearing your search or choosing a different colour filter.'
                : 'Select text on any webpage with the StickyDot extension and your synced notes will appear here.'}
            </p>
            {hasFilters && (
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setSearchInput('');
                  setSearchQuery('');
                  setColorFilter('all');
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="notes-grid">
            {notes.map((note) => (
              <NoteCard
                key={note.id}
                note={note}
                onEdit={(n) => setEditingNote(n)}
                onDelete={handleDeleteNote}
              />
            ))}
          </div>
        )}
      </main>

      {editingNote && (
        <NoteEditorModal
          note={editingNote}
          onSave={handleSaveNote}
          onClose={() => setEditingNote(null)}
        />
      )}
    </div>
  );
}
