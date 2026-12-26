import { normalizeUrl } from './url.js';
import { getNoteTheme } from './constants.js';
import { ensureTipTapDoc, extractPlainTextFromDoc } from './docUtils.js';
import { normalizeDrawing } from './drawing.js';

// Client-side soft check matching server/src/utils/constants.js limits so we
// can warn users clearly if a drawing is too large before/after upload.
export const MAX_DRAWING_STROKES = 200;
export const MAX_DRAWING_TOTAL_POINTS = 15000;

export function isDrawingLimitError(status, message) {
  if (status === 413) return true;
  return /drawing|stroke|point|too large|payload/i.test(String(message || ''));
}

export function getDrawingLimitMessage(drawing) {
  const normalized = normalizeDrawing(drawing);
  if (normalized.strokes.length > MAX_DRAWING_STROKES) {
    return `Drawing is too large to sync (max ${MAX_DRAWING_STROKES} strokes). Erase a few strokes and try again.`;
  }
  const totalPoints = normalized.strokes.reduce((sum, s) => sum + s.points.length, 0);
  if (totalPoints > MAX_DRAWING_TOTAL_POINTS) {
    return 'Drawing is too detailed to sync. Erase a few strokes and try again.';
  }
  return null;
}

export function buildServerNotePayload(note) {
  const theme = getNoteTheme(note.backgroundColor || note.color);
  const content = ensureTipTapDoc(note);
  const plainText = extractPlainTextFromDoc(content);
  const drawing = normalizeDrawing(note.drawing);

  return {
    clientId: note.clientId,
    url: normalizeUrl(note.url || ''),
    pageTitle: note.pageTitle || '',
    selectedText: note.selectedText || '',
    prefix: note.prefix || '',
    suffix: note.suffix || '',
    content,
    plainText,
    drawing,
    backgroundColor: theme.bg,
    position: note.position || null,
    size: note.size || undefined,
    updatedAt: note.updatedAt || new Date().toISOString(),
  };
}

export function serverNoteToLocal(serverNote, ownerUserId) {
  const theme = getNoteTheme(serverNote.backgroundColor);
  return {
    clientId: serverNote.clientId,
    serverId: serverNote.id || serverNote._id,
    ownerUserId: ownerUserId || serverNote.userId || null,
    url: normalizeUrl(serverNote.url || ''),
    pageTitle: serverNote.pageTitle || '',
    selectedText: serverNote.selectedText || '',
    prefix: serverNote.prefix || '',
    suffix: serverNote.suffix || '',
    content: serverNote.content || ensureTipTapDoc({}),
    plainText: serverNote.plainText || '',
    text: serverNote.plainText || '',
    drawing: normalizeDrawing(serverNote.drawing),
    backgroundColor: theme.bg,
    color: theme.dot,
    position: serverNote.position || null,
    size: serverNote.size || null,
    createdAt: serverNote.createdAt || new Date().toISOString(),
    updatedAt: serverNote.updatedAt || new Date().toISOString(),
    syncStatus: 'synced',
    syncError: null,
  };
}

function getTimeMs(value) {
  const ms = new Date(value || 0).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Merge server notes into local notes with two strict guarantees:
 * 1. Tombstones always win — a locally deleted note never comes back.
 * 2. When a note was edited in both places, the newer updatedAt wins.
 */
export function mergeServerNotes({ localNotes, serverNotes, tombstones, ownerUserId }) {
  const tombstoneSet = new Set(tombstones.map((t) => t.clientId));
  const localByClientId = new Map(localNotes.map((n) => [n.clientId, n]));
  const merged = new Map();
  const serverIdsToDelete = [];

  for (const sNote of serverNotes) {
    if (!sNote || !sNote.clientId) continue;

    // Never resurrect a note the user deleted offline.
    if (tombstoneSet.has(sNote.clientId)) {
      serverIdsToDelete.push({
        clientId: sNote.clientId,
        serverId: sNote.id || sNote._id,
      });
      continue;
    }

    const mappedServer = serverNoteToLocal(sNote, ownerUserId);
    const local = localByClientId.get(sNote.clientId);

    if (!local) {
      merged.set(sNote.clientId, mappedServer);
      continue;
    }

    // If local note has unsynced edits, keep whichever edit is more recent.
    if (local.syncStatus && local.syncStatus !== 'synced') {
      const serverTime = getTimeMs(mappedServer.updatedAt);
      const localTime = getTimeMs(local.updatedAt);
      if (serverTime > localTime) {
        merged.set(sNote.clientId, mappedServer);
      } else {
        merged.set(sNote.clientId, {
          ...local,
          serverId: mappedServer.serverId || local.serverId || null,
          ownerUserId: ownerUserId || local.ownerUserId || null,
        });
      }
      continue;
    }

    merged.set(sNote.clientId, mappedServer);
  }

  // Preserve local-only notes that aren't on the server yet (unless deleted).
  for (const local of localNotes) {
    if (!local || !local.clientId) continue;
    if (tombstoneSet.has(local.clientId)) continue;
    if (merged.has(local.clientId)) continue;
    // Keep unsynced local notes; drop already-synced notes removed from server elsewhere.
    if (local.syncStatus !== 'synced') {
      merged.set(local.clientId, local);
    }
  }

  return {
    mergedNotes: Array.from(merged.values()),
    serverIdsToDelete,
  };
}

/**
 * Push pending deletes, push pending creates/edits, then pull & merge from server.
 * Pure orchestration taking `storage` and `apiFetch` so it can be unit-tested in Node.
 */
export async function runSync({ storage, apiFetch }) {
  const auth = await storage.getAuth();
  if (!auth || !auth.token || auth.expired) {
    return {
      ok: false,
      authExpired: Boolean(auth?.expired),
      loggedOut: !auth,
      offline: false,
    };
  }

  const ownerUserId = auth.user?.id || null;
  let notes = await storage.getNotes();
  let tombstones = await storage.getTombstones();

  let offline = false;
  let authExpired = false;
  let syncedCount = 0;

  // 1) Push pending deletes first so deleted notes never come back.
  const remainingTombstones = [];
  const deletedThisCycle = [];
  for (const tomb of tombstones) {
    if (offline || authExpired) {
      remainingTombstones.push(tomb);
      continue;
    }

    if (!tomb.serverId) {
      // We'll match its serverId during the pull step below and delete it then.
      remainingTombstones.push(tomb);
      continue;
    }

    try {
      const res = await apiFetch(`/api/notes/${tomb.serverId}`, {
        method: 'DELETE',
        token: auth.token,
      });

      if (res.status === 401) {
        authExpired = true;
        remainingTombstones.push(tomb);
        continue;
      }

      if (res.ok || res.status === 404) {
        syncedCount += 1;
        deletedThisCycle.push(tomb);
        continue; // Deleted (or already gone) on server — drop tombstone.
      }

      remainingTombstones.push(tomb);
    } catch {
      offline = true;
      remainingTombstones.push(tomb);
    }
  }
  tombstones = remainingTombstones;
  await storage.setTombstones(tombstones);

  if (authExpired) {
    await storage.setAuth({ ...auth, token: null, expired: true });
    return { ok: false, authExpired: true, offline: false, syncedCount };
  }

  // 2) Push pending creates and edits (including drawing, colour, position, size).
  const tombstoneSet = new Set(tombstones.map((t) => t.clientId));
  const nextNotes = [];

  for (const note of notes) {
    if (tombstoneSet.has(note.clientId)) {
      continue;
    }

    if (offline || authExpired || note.syncStatus === 'synced') {
      nextNotes.push(note);
      continue;
    }

    // Clear client-side warning if a drawing exceeds the server's limit.
    const localLimitErr = getDrawingLimitMessage(note.drawing);
    if (localLimitErr) {
      nextNotes.push({ ...note, syncStatus: 'error', syncError: localLimitErr });
      continue;
    }

    const payload = buildServerNotePayload(note);

    try {
      const isUpdate = Boolean(note.serverId);
      const res = isUpdate
        ? await apiFetch(`/api/notes/${note.serverId}`, {
            method: 'PUT',
            token: auth.token,
            body: payload,
          })
        : await apiFetch('/api/notes', {
            method: 'POST',
            token: auth.token,
            body: payload,
          });

      if (res.status === 401) {
        authExpired = true;
        nextNotes.push({ ...note, syncStatus: 'pending' });
        continue;
      }

      // If an update targeted a note deleted on the server, recreate it safely
      // unless it's in our own tombstone list.
      if (isUpdate && res.status === 404) {
        const recreate = await apiFetch('/api/notes', {
          method: 'POST',
          token: auth.token,
          body: payload,
        });
        if (recreate.status === 401) {
          authExpired = true;
          nextNotes.push({ ...note, syncStatus: 'pending' });
          continue;
        }
        if (recreate.ok && recreate.data?.note) {
          nextNotes.push(serverNoteToLocal(recreate.data.note, ownerUserId));
          syncedCount += 1;
          continue;
        }
      }

      if (!res.ok) {
        const errMsg = res.data?.error || 'Could not sync note.';
        if (isDrawingLimitError(res.status, errMsg)) {
          nextNotes.push({
            ...note,
            syncStatus: 'error',
            syncError: 'This drawing is too large to sync to the server. Erase a few strokes and try again.',
          });
        } else {
          nextNotes.push({
            ...note,
            syncStatus: 'error',
            syncError: errMsg,
          });
        }
        continue;
      }

      if (res.data?.note) {
        nextNotes.push(serverNoteToLocal(res.data.note, ownerUserId));
        syncedCount += 1;
      } else {
        nextNotes.push(note);
      }
    } catch {
      offline = true;
      nextNotes.push({ ...note, syncStatus: 'pending' });
    }
  }

  notes = nextNotes;
  await storage.setNotes(notes);

  if (authExpired) {
    await storage.setAuth({ ...auth, token: null, expired: true });
    return { ok: false, authExpired: true, offline: false, syncedCount };
  }

  // 3) Pull all notes from server and merge (last-write-wins + tombstones win).
  if (!offline) {
    try {
      const pullRes = await apiFetch('/api/notes', {
        method: 'GET',
        token: auth.token,
      });

      if (pullRes.status === 401) {
        await storage.setAuth({ ...auth, token: null, expired: true });
        return { ok: false, authExpired: true, offline: false, syncedCount };
      }

      if (pullRes.ok && Array.isArray(pullRes.data?.notes)) {
        const { mergedNotes, serverIdsToDelete } = mergeServerNotes({
          localNotes: notes,
          serverNotes: pullRes.data.notes,
          tombstones: [...tombstones, ...deletedThisCycle],
          ownerUserId,
        });

        notes = mergedNotes;
        await storage.setNotes(notes);

        // Retry deleting any tombstones whose serverId we just discovered.
        if (serverIdsToDelete.length > 0) {
          const deletedOk = new Set();
          for (const target of serverIdsToDelete) {
            try {
              const delRes = await apiFetch(`/api/notes/${target.serverId}`, {
                method: 'DELETE',
                token: auth.token,
              });
              if (delRes.ok || delRes.status === 404) {
                deletedOk.add(target.clientId);
                syncedCount += 1;
              }
            } catch {
              offline = true;
              break;
            }
          }
          if (deletedOk.size > 0) {
            tombstones = tombstones.filter((t) => !deletedOk.has(t.clientId));
            await storage.setTombstones(tombstones);
          }
        }
      }
    } catch {
      offline = true;
    }
  }

  const pendingCount =
    notes.filter((n) => n.syncStatus === 'pending').length + tombstones.length;
  const errorCount = notes.filter((n) => n.syncStatus === 'error').length;

  await storage.setSyncMeta({
    lastSyncedAt: offline ? undefined : new Date().toISOString(),
    offline,
    pendingCount,
    errorCount,
  });

  return {
    ok: !offline && !authExpired,
    offline,
    authExpired,
    syncedCount,
    pendingCount,
    errorCount,
  };
}
