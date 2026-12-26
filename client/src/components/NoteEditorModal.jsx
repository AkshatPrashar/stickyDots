import { useEffect, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import {
  NOTE_COLORS,
  FONTS,
  TEXT_SIZES,
  TEXT_COLOR_SWATCHES,
  HIGHLIGHT_SWATCHES,
  getNoteTheme,
} from '../constants.js';
import {
  getTipTapExtensions,
  extractPlainTextFromDoc,
  createEmptyDoc,
} from '../tiptapExtensions.js';
import { hasDrawingStrokes } from '../drawing.js';
import DrawingView from './DrawingView.jsx';
import Icon from './Icons.jsx';

export default function NoteEditorModal({ note, onSave, onClose }) {
  const [backgroundColor, setBackgroundColor] = useState(
    getNoteTheme(note.backgroundColor).bg
  );
  const [openMenu, setOpenMenu] = useState(null); // 'aa' | 'color' | null
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflictNotice, setConflictNotice] = useState('');

  const theme = getNoteTheme(backgroundColor);
  const hasDrawing = hasDrawingStrokes(note.drawing);

  const editor = useEditor({
    extensions: getTipTapExtensions(),
    content: note.content?.type === 'doc' ? note.content : createEmptyDoc(),
  });

  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        if (openMenu) {
          setOpenMenu(null);
        } else {
          onClose();
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [openMenu, onClose]);

  async function handleSave() {
    if (!editor) return;
    const content = editor.getJSON();
    const plainText = extractPlainTextFromDoc(content);

    if (!plainText.trim() && !hasDrawing) {
      setError('Note must contain text or a drawing.');
      return;
    }

    setSaving(true);
    setError('');
    setConflictNotice('');

    try {
      // Send updatedAt so last-write-wins conflict handling works with the extension.
      // Never modify or strip note.drawing — drawings are view-only here and always kept intact.
      const result = await onSave(note.id, {
        content,
        plainText,
        backgroundColor: theme.bg,
        updatedAt: note.updatedAt,
      });

      if (result?.conflict) {
        setConflictNotice(
          'A newer edit from the extension was kept. Showing the latest version.'
        );
        if (result.note?.content) {
          editor.commands.setContent(result.note.content);
        }
        if (result.note?.backgroundColor) {
          setBackgroundColor(getNoteTheme(result.note.backgroundColor).bg);
        }
        return;
      }

      onClose();
    } catch (err) {
      setError(err.message || 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }

  const textAttrs = editor?.getAttributes('textStyle') || {};
  const activeFont = textAttrs.fontFamily || FONTS[0].value;
  const activeSize = textAttrs.fontSize || '16px';

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="editor-modal"
        style={{ backgroundColor: theme.bg }}
        role="dialog"
        aria-modal="true"
        aria-label="Edit sticky note"
      >
        <header className="editor-header">
          <div className="paper-swatch-row" role="group" aria-label="Note colour">
            {NOTE_COLORS.map((col) => (
              <button
                key={col.id}
                type="button"
                className={`paper-swatch ${theme.id === col.id ? 'is-active' : ''}`}
                style={{ backgroundColor: col.bg, '--swatch-dot': col.dot }}
                title={col.label}
                aria-label={`${col.label} paper`}
                aria-pressed={theme.id === col.id}
                onClick={() => setBackgroundColor(col.bg)}
              />
            ))}
          </div>
          <button
            type="button"
            className="icon-btn"
            title="Close"
            aria-label="Close editor"
            onClick={onClose}
          >
            <Icon name="x" size={18} />
          </button>
        </header>

        {conflictNotice && (
          <p className="editor-notice editor-notice-warn" role="status">
            {conflictNotice}
          </p>
        )}

        <div
          className="editor-body"
          onMouseDown={() => {
            if (openMenu) setOpenMenu(null);
          }}
        >
          <EditorContent editor={editor} className="editor-tiptap" />

          {hasDrawing && (
            <div className="editor-drawing-preview">
              <span className="editor-drawing-label">
                Drawing (view-only — kept safely when saving)
              </span>
              <DrawingView drawing={note.drawing} className="drawing-view-modal" />
            </div>
          )}
        </div>

        {editor && (
          <div className="editor-toolbar-area">
            <div className="floating-bar" role="toolbar" aria-label="Formatting tools">
              <button
                type="button"
                className={`tool-btn ${editor.isActive('bold') ? 'is-active' : ''}`}
                title="Bold"
                aria-label="Bold"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBold().run()}
              >
                <Icon name="bold" size={18} />
              </button>
              <button
                type="button"
                className={`tool-btn ${editor.isActive('italic') ? 'is-active' : ''}`}
                title="Italic"
                aria-label="Italic"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleItalic().run()}
              >
                <Icon name="italic" size={18} />
              </button>
              <button
                type="button"
                className={`tool-btn ${editor.isActive('underline') ? 'is-active' : ''}`}
                title="Underline"
                aria-label="Underline"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleUnderline().run()}
              >
                <Icon name="underline" size={18} />
              </button>
              <button
                type="button"
                className={`tool-btn ${editor.isActive('bulletList') ? 'is-active' : ''}`}
                title="Bullet list"
                aria-label="Bullet list"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleBulletList().run()}
              >
                <Icon name="list" size={18} />
              </button>
              <button
                type="button"
                className={`tool-btn ${editor.isActive('taskList') ? 'is-active' : ''}`}
                title="Checklist"
                aria-label="Checklist"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => editor.chain().focus().toggleTaskList().run()}
              >
                <Icon name="listTodo" size={18} />
              </button>
              <button
                type="button"
                className={`tool-btn tool-aa ${openMenu === 'aa' ? 'is-active' : ''}`}
                title="Font and size"
                aria-label="Font and size"
                aria-expanded={openMenu === 'aa'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setOpenMenu(openMenu === 'aa' ? null : 'aa')}
              >
                Aa
              </button>
              <button
                type="button"
                className={`tool-btn ${openMenu === 'color' ? 'is-active' : ''}`}
                title="Text and highlight colours"
                aria-label="Text and highlight colours"
                aria-expanded={openMenu === 'color'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setOpenMenu(openMenu === 'color' ? null : 'color')}
              >
                <Icon name="palette" size={18} />
              </button>
            </div>

            {openMenu === 'aa' && (
              <div className="editor-popover">
                <div className="popover-label">Font</div>
                <div className="chip-grid">
                  {FONTS.map((font) => (
                    <button
                      key={font.label}
                      type="button"
                      className={`chip-btn ${activeFont === font.value ? 'is-active' : ''}`}
                      style={{ fontFamily: font.value }}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editor.chain().focus().setFontFamily(font.value).run()}
                    >
                      {font.label}
                    </button>
                  ))}
                </div>
                <div className="popover-label">Size</div>
                <div className="chip-row">
                  {TEXT_SIZES.map((sz) => (
                    <button
                      key={sz.label}
                      type="button"
                      className={`chip-btn ${activeSize === sz.value ? 'is-active' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editor.chain().focus().setFontSize(sz.value).run()}
                    >
                      {sz.label === 'Extra large' ? 'XL' : sz.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {openMenu === 'color' && (
              <div className="editor-popover">
                <div className="popover-label">Text colour</div>
                <div className="swatch-row">
                  {TEXT_COLOR_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      className="color-swatch"
                      style={{ backgroundColor: sw.value }}
                      title={sw.label}
                      aria-label={`Text colour ${sw.label}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => editor.chain().focus().setColor(sw.value).run()}
                    />
                  ))}
                  <input
                    type="color"
                    className="custom-color-input"
                    title="Custom text colour"
                    aria-label="Custom text colour"
                    defaultValue={textAttrs.color || '#2B2A27'}
                    onChange={(e) => editor.chain().focus().setColor(e.target.value).run()}
                  />
                </div>
                <div className="popover-label">Highlight</div>
                <div className="swatch-row">
                  {HIGHLIGHT_SWATCHES.map((sw) => (
                    <button
                      key={sw.label}
                      type="button"
                      className={`color-swatch ${sw.value ? '' : 'swatch-none'}`}
                      style={sw.value ? { backgroundColor: sw.value } : undefined}
                      title={sw.value ? `Highlight ${sw.label}` : 'Remove highlight'}
                      aria-label={sw.value ? `Highlight ${sw.label}` : 'Remove highlight'}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        sw.value
                          ? editor.chain().focus().setHighlight({ color: sw.value }).run()
                          : editor.chain().focus().unsetHighlight().run()
                      }
                    >
                      {!sw.value && <Icon name="x" size={11} />}
                    </button>
                  ))}
                  <input
                    type="color"
                    className="custom-color-input"
                    title="Custom highlight colour"
                    aria-label="Custom highlight colour"
                    defaultValue="#FFF0A0"
                    onChange={(e) =>
                      editor.chain().focus().setHighlight({ color: e.target.value }).run()
                    }
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <p className="editor-notice editor-notice-error" role="alert">
            {error}
          </p>
        )}

        <footer className="editor-footer">
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </footer>
      </div>
    </div>
  );
}
