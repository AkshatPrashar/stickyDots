// Text anchoring helpers for saving selection context (prefix/suffix)
// and restoring dots after reloads, even across bold tags or links.

const IGNORED_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'TEXTAREA',
  'TITLE',
  'HEAD',
]);

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'BR',
  'DD',
  'DETAILS',
  'DIALOG',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'FORM',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'NAV',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'TBODY',
  'TD',
  'TFOOT',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

const CONTEXT_LENGTH = 30;

export function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function getNearestBlockAncestor(node, root) {
  let el = node.parentElement;
  while (el && el !== root) {
    if (BLOCK_TAGS.has(el.tagName)) {
      return el;
    }
    el = el.parentElement;
  }
  return root;
}

function shouldSkipTextNode(node, extensionHostId) {
  const parent = node.parentElement;
  if (!parent) return true;

  let el = parent;
  while (el) {
    if (el.id === extensionHostId || IGNORED_TAGS.has(el.tagName)) {
      return true;
    }
    el = el.parentElement;
  }

  return false;
}

/**
 * Walks all content text nodes inside `root` and builds one normalized string
 * where runs of whitespace collapse to a single space.
 * Each segment records where a text node starts/ends inside `text`.
 */
export function buildTextMap(root, extensionHostId = 'stickydot-root') {
  const walker = root.ownerDocument.createTreeWalker(
    root,
    4 /* NodeFilter.SHOW_TEXT */
  );

  const segments = [];
  let text = '';
  let lastWasSpace = true; // Trim leading whitespace naturally.
  let lastBlock = null;

  let node = walker.nextNode();
  while (node) {
    if (!shouldSkipTextNode(node, extensionHostId)) {
      const raw = node.nodeValue || '';
      if (raw.length > 0) {
        const block = getNearestBlockAncestor(node, root);
        // Add a single space between different block elements so text across
        // paragraphs doesn't smash together.
        if (lastBlock && block !== lastBlock && !lastWasSpace) {
          text += ' ';
          lastWasSpace = true;
        }
        lastBlock = block;

        const normStart = text.length;
        let appended = '';
        for (let i = 0; i < raw.length; i += 1) {
          const ch = raw[i];
          if (/\s/.test(ch)) {
            if (!lastWasSpace) {
              appended += ' ';
              lastWasSpace = true;
            }
          } else {
            appended += ch;
            lastWasSpace = false;
          }
        }

        if (appended.length > 0) {
          text += appended;
          segments.push({
            node,
            raw,
            normStart,
            normEnd: text.length,
          });
        }
      }
    }
    node = walker.nextNode();
  }

  // Remove any trailing space without breaking segment bounds.
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    const lastSeg = segments[segments.length - 1];
    if (lastSeg && lastSeg.normEnd > text.length) {
      lastSeg.normEnd = text.length;
      if (lastSeg.normEnd <= lastSeg.normStart) {
        segments.pop();
      }
    }
  }

  return { text, segments };
}

/**
 * Convert a raw DOM position (node, offset) inside a text node into a
 * normalized character index in `map.text`.
 */
function rawOffsetToNormIndex(map, targetNode, rawOffset, isEnd) {
  const seg = map.segments.find((s) => s.node === targetNode);
  if (!seg) return -1;

  // Walk the same collapsing rule as buildTextMap to find exact norm index.
  let normCount = 0;
  let prevWasSpace = seg.normStart === 0 || map.text[seg.normStart - 1] === ' ';

  const limit = Math.min(rawOffset, seg.raw.length);
  for (let i = 0; i < limit; i += 1) {
    const ch = seg.raw[i];
    if (/\s/.test(ch)) {
      if (!prevWasSpace) {
        normCount += 1;
        prevWasSpace = true;
      }
    } else {
      normCount += 1;
      prevWasSpace = false;
    }
  }

  const index = seg.normStart + normCount;
  return isEnd ? Math.min(index, seg.normEnd) : Math.min(index, seg.normEnd);
}

/**
 * Convert a normalized character index in `map.text` back to a DOM (node, offset).
 * Set `isEnd = true` for the end boundary of a Range.
 */
function normIndexToRawPosition(map, normIndex, isEnd) {
  if (map.segments.length === 0) return null;

  const clamped = Math.max(0, Math.min(normIndex, map.text.length));

  for (let i = 0; i < map.segments.length; i += 1) {
    const seg = map.segments[i];
    const inRange = isEnd
      ? clamped > seg.normStart && clamped <= seg.normEnd
      : clamped >= seg.normStart && clamped < seg.normEnd;

    if (!inRange) continue;

    const targetOffsetInSeg = clamped - seg.normStart;
    let normSeen = 0;
    let prevWasSpace = seg.normStart === 0 || map.text[seg.normStart - 1] === ' ';

    for (let rawIdx = 0; rawIdx < seg.raw.length; rawIdx += 1) {
      if (!isEnd && normSeen === targetOffsetInSeg) {
        // Skip leading whitespace before the real character starts.
        if (/\s/.test(seg.raw[rawIdx])) {
          continue;
        }
        return { node: seg.node, offset: rawIdx };
      }

      const ch = seg.raw[rawIdx];
      if (/\s/.test(ch)) {
        if (!prevWasSpace) {
          normSeen += 1;
          prevWasSpace = true;
        }
      } else {
        normSeen += 1;
        prevWasSpace = false;
      }

      if (isEnd && normSeen === targetOffsetInSeg) {
        return { node: seg.node, offset: rawIdx + 1 };
      }
    }

    return { node: seg.node, offset: seg.raw.length };
  }

  // If the boundary fell on a synthetic block-separator space, snap to the
  // nearest real text segment.
  if (isEnd) {
    for (let i = map.segments.length - 1; i >= 0; i -= 1) {
      if (map.segments[i].normEnd <= clamped) {
        const seg = map.segments[i];
        return { node: seg.node, offset: seg.raw.length };
      }
    }
  } else {
    for (let i = 0; i < map.segments.length; i += 1) {
      if (map.segments[i].normStart >= clamped) {
        return { node: map.segments[i].node, offset: 0 };
      }
    }
  }

  return null;
}

function findBoundaryTextPosition(range, edge) {
  const container = edge === 'start' ? range.startContainer : range.endContainer;
  const offset = edge === 'start' ? range.startOffset : range.endOffset;

  if (container.nodeType === 3 /* Node.TEXT_NODE */) {
    return { node: container, offset };
  }

  // Element boundary: pick the adjacent child text node inside the element.
  const childIndex =
    edge === 'start' ? offset : Math.max(0, offset - 1);
  const child = container.childNodes[childIndex];
  if (!child) return null;

  const walker = container.ownerDocument.createTreeWalker(child, 4);
  if (edge === 'start') {
    const first = child.nodeType === 3 ? child : walker.nextNode();
    return first ? { node: first, offset: 0 } : null;
  }

  let last = child.nodeType === 3 ? child : null;
  let next = walker.nextNode();
  while (next) {
    last = next;
    next = walker.nextNode();
  }
  return last ? { node: last, offset: (last.nodeValue || '').length } : null;
}

/**
 * Save up to 30 characters before and after the selected text.
 */
export function extractSelectionContext(range, root = document.body) {
  const selectedText = normalizeWhitespace(range.toString());
  if (!selectedText) {
    return { selectedText: '', prefix: '', suffix: '' };
  }

  const map = buildTextMap(root);
  const startPos = findBoundaryTextPosition(range, 'start');
  const endPos = findBoundaryTextPosition(range, 'end');

  let startIdx = startPos
    ? rawOffsetToNormIndex(map, startPos.node, startPos.offset, false)
    : -1;
  let endIdx = endPos
    ? rawOffsetToNormIndex(map, endPos.node, endPos.offset, true)
    : -1;

  // Trim any leading/trailing spaces included in the raw selection boundary.
  if (startIdx >= 0 && endIdx > startIdx) {
    while (startIdx < endIdx && map.text[startIdx] === ' ') startIdx += 1;
    while (endIdx > startIdx && map.text[endIdx - 1] === ' ') endIdx -= 1;
  }

  // Fallback if the range couldn't map cleanly directly.
  if (startIdx < 0 || endIdx <= startIdx) {
    const found = map.text.indexOf(selectedText);
    if (found < 0) {
      return { selectedText, prefix: '', suffix: '' };
    }
    startIdx = found;
    endIdx = found + selectedText.length;
  }

  const prefix = map.text.slice(Math.max(0, startIdx - CONTEXT_LENGTH), startIdx);
  const suffix = map.text.slice(endIdx, endIdx + CONTEXT_LENGTH);

  return { selectedText, prefix, suffix };
}

function scoreContextMatch(fullText, matchStart, matchEnd, prefix, suffix) {
  let score = 0;

  if (prefix) {
    const actualPrefix = fullText.slice(
      Math.max(0, matchStart - prefix.length),
      matchStart
    );
    // Count matching characters going backwards from the start of the selection.
    let matched = 0;
    const minLen = Math.min(prefix.length, actualPrefix.length);
    for (let i = 1; i <= minLen; i += 1) {
      if (prefix[prefix.length - i] === actualPrefix[actualPrefix.length - i]) {
        matched += 1;
      } else {
        break;
      }
    }
    score += matched;
  }

  if (suffix) {
    const actualSuffix = fullText.slice(matchEnd, matchEnd + suffix.length);
    // Count matching characters going forwards from the end of the selection.
    let matched = 0;
    const minLen = Math.min(suffix.length, actualSuffix.length);
    for (let i = 0; i < minLen; i += 1) {
      if (suffix[i] === actualSuffix[i]) {
        matched += 1;
      } else {
        break;
      }
    }
    score += matched;
  }

  return score;
}

/**
 * Pure helper to pick the best start/end index for `selectedText` in `fullText`
 * using `prefix` and `suffix` to disambiguate duplicate occurrences.
 */
export function findBestMatchIndices(fullText, selectedText, prefix = '', suffix = '') {
  const needle = normalizeWhitespace(selectedText);
  if (!needle || !fullText) return [];

  const normPrefix = String(prefix || '').replace(/\s+/g, ' ');
  const normSuffix = String(suffix || '').replace(/\s+/g, ' ');

  const candidates = [];
  let searchFrom = 0;

  while (searchFrom <= fullText.length - needle.length) {
    const idx = fullText.indexOf(needle, searchFrom);
    if (idx === -1) break;
    const end = idx + needle.length;
    candidates.push({
      start: idx,
      end,
      score: scoreContextMatch(fullText, idx, end, normPrefix, normSuffix),
    });
    searchFrom = idx + 1;
  }

  // Fallback to case-insensitive search if exact case didn't match.
  if (candidates.length === 0) {
    const lowerText = fullText.toLowerCase();
    const lowerNeedle = needle.toLowerCase();
    const lowerPrefix = normPrefix.toLowerCase();
    const lowerSuffix = normSuffix.toLowerCase();

    searchFrom = 0;
    while (searchFrom <= lowerText.length - lowerNeedle.length) {
      const idx = lowerText.indexOf(lowerNeedle, searchFrom);
      if (idx === -1) break;
      const end = idx + lowerNeedle.length;
      candidates.push({
        start: idx,
        end,
        score: scoreContextMatch(lowerText, idx, end, lowerPrefix, lowerSuffix),
      });
      searchFrom = idx + 1;
    }
  }

  // Highest context score first; ties preserve document order.
  candidates.sort((a, b) => b.score - a.score || a.start - b.start);
  return candidates;
}

function isRangeVisible(range) {
  const rects = Array.from(range.getClientRects()).filter(
    (r) => r.width > 0 && r.height > 0
  );
  if (rects.length > 0) return true;
  const box = range.getBoundingClientRect();
  return box.width > 0 || box.height > 0;
}

/**
 * Find the saved note's text in the DOM and return a live Range, or null.
 * Uses prefix/suffix scoring when the same text appears more than once.
 */
export function findRangeForNote(note, root = document.body) {
  if (!note || !note.selectedText || !root) return null;

  const map = buildTextMap(root);
  const candidates = findBestMatchIndices(
    map.text,
    note.selectedText,
    note.prefix || '',
    note.suffix || ''
  );

  if (candidates.length === 0) return null;

  let firstRange = null;

  for (const candidate of candidates) {
    const startPos = normIndexToRawPosition(map, candidate.start, false);
    const endPos = normIndexToRawPosition(map, candidate.end, true);
    if (!startPos || !endPos) continue;

    try {
      const range = root.ownerDocument.createRange();
      range.setStart(startPos.node, startPos.offset);
      range.setEnd(endPos.node, endPos.offset);

      if (!firstRange) firstRange = range;
      if (isRangeVisible(range)) {
        return range;
      }
    } catch {
      // Skip invalid DOM positions and try the next candidate.
    }
  }

  return firstRange;
}
