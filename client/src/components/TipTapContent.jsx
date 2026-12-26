// Safely renders TipTap JSON directly as React elements (no dangerouslySetInnerHTML).

function renderTextWithMarks(node, key) {
  let content = node.text || '';
  const marks = Array.isArray(node.marks) ? node.marks : [];

  for (let i = 0; i < marks.length; i += 1) {
    const mark = marks[i];
    if (!mark || !mark.type) continue;

    if (mark.type === 'bold') {
      content = <strong key={`${key}-b-${i}`}>{content}</strong>;
    } else if (mark.type === 'italic') {
      content = <em key={`${key}-i-${i}`}>{content}</em>;
    } else if (mark.type === 'underline') {
      content = <u key={`${key}-u-${i}`}>{content}</u>;
    } else if (mark.type === 'strike') {
      content = <s key={`${key}-s-${i}`}>{content}</s>;
    } else if (mark.type === 'code') {
      content = <code key={`${key}-c-${i}`}>{content}</code>;
    } else if (mark.type === 'highlight') {
      const color = mark.attrs?.color || '#FFF0A0';
      content = (
        <mark key={`${key}-h-${i}`} style={{ backgroundColor: color, color: 'inherit' }}>
          {content}
        </mark>
      );
    } else if (mark.type === 'textStyle') {
      const style = {};
      if (mark.attrs?.color) style.color = mark.attrs.color;
      if (mark.attrs?.fontFamily) style.fontFamily = mark.attrs.fontFamily;
      if (mark.attrs?.fontSize) style.fontSize = mark.attrs.fontSize;
      content = (
        <span key={`${key}-ts-${i}`} style={style}>
          {content}
        </span>
      );
    }
  }

  return <span key={key}>{content}</span>;
}

function renderNode(node, key) {
  if (!node || typeof node !== 'object') return null;

  if (node.type === 'text') {
    return renderTextWithMarks(node, key);
  }

  if (node.type === 'hardBreak') {
    return <br key={key} />;
  }

  const children = Array.isArray(node.content)
    ? node.content.map((child, idx) => renderNode(child, `${key}-${idx}`))
    : null;

  if (node.type === 'doc') {
    return <div className="rich-content">{children}</div>;
  }

  if (node.type === 'paragraph') {
    return <p key={key}>{children || '\u00A0'}</p>;
  }

  if (node.type === 'bulletList') {
    return <ul key={key}>{children}</ul>;
  }

  if (node.type === 'orderedList') {
    return <ol key={key}>{children}</ol>;
  }

  if (node.type === 'listItem') {
    return <li key={key}>{children}</li>;
  }

  if (node.type === 'taskList') {
    return (
      <ul key={key} className="rich-task-list">
        {children}
      </ul>
    );
  }

  if (node.type === 'taskItem') {
    const checked = Boolean(node.attrs?.checked);
    return (
      <li key={key} className={checked ? 'rich-task-item is-checked' : 'rich-task-item'}>
        <input type="checkbox" checked={checked} readOnly tabIndex={-1} aria-hidden="true" />
        <div className="rich-task-body">{children}</div>
      </li>
    );
  }

  return <div key={key}>{children}</div>;
}

export default function TipTapContent({ content }) {
  if (!content || typeof content !== 'object' || content.type !== 'doc') {
    return null;
  }
  return renderNode(content, 'doc');
}
