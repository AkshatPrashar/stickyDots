import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildServerNotePayload,
  mergeServerNotes,
  runSync,
  isDrawingLimitError,
  MAX_DRAWING_STROKES,
} from '../src/sync.js';

function createMemoryStorage(initial = {}) {
  let notes = initial.notes ? structuredClone(initial.notes) : [];
  let tombstones = initial.tombstones ? structuredClone(initial.tombstones) : [];
  let auth = initial.auth !== undefined ? structuredClone(initial.auth) : {
    token: 'jwt-abc',
    user: { id: 'user-1', name: 'Asha', email: 'asha@example.com' },
    expired: false,
  };
  let meta = {};

  return {
    async getNotes() { return structuredClone(notes); },
    async setNotes(v) { notes = structuredClone(v); },
    async getTombstones() { return structuredClone(tombstones); },
    async setTombstones(v) { tombstones = structuredClone(v); },
    async getAuth() { return structuredClone(auth); },
    async setAuth(v) { auth = structuredClone(v); },
    async setSyncMeta(v) { meta = { ...meta, ...v }; },
    snapshot() { return { notes, tombstones, auth, meta }; },
  };
}

const sampleStroke = {
  id: 's1',
  tool: 'pen',
  color: '#2B2A27',
  size: 6,
  simulatePressure: false,
  points: [[10, 20, 0.5], [40, 45, 0.6]],
};

test('buildServerNotePayload syncs all fields and maps legacy colours', () => {
  const payload = buildServerNotePayload({
    clientId: 'cid-1',
    url: 'https://example.com/page?utm_source=x#top',
    pageTitle: 'Example',
    selectedText: 'hello world',
    prefix: 'before ',
    suffix: ' after',
    text: 'Legacy note text',
    backgroundColor: '#fef9c3', // legacy Step 4 yellow -> Butter #FFF3B8
    drawing: { version: 1, strokes: [sampleStroke] },
    position: { x: 100, y: 120 },
    size: { width: 350, height: 310 },
    updatedAt: '2026-01-01T10:00:00.000Z',
  });

  assert.equal(payload.url, 'https://example.com/page');
  assert.equal(payload.backgroundColor, '#FFF3B8');
  assert.deepEqual(payload.position, { x: 100, y: 120 });
  assert.deepEqual(payload.size, { width: 350, height: 310 });
  assert.equal(payload.drawing.strokes.length, 1);
  assert.equal(payload.content.type, 'doc');
  assert.equal(payload.plainText, 'Legacy note text');
});

test('offline delete tombstone prevents a deleted note from ever coming back', async () => {
  const storage = createMemoryStorage({
    notes: [],
    tombstones: [{ clientId: 'deleted-1', serverId: 'srv-del-1', deletedAt: '2026-01-01T12:00:00.000Z' }],
  });

  const calls = [];
  const apiFetch = async (path, opts) => {
    calls.push(`${opts.method} ${path}`);
    if (opts.method === 'DELETE' && path === '/api/notes/srv-del-1') {
      return { ok: true, status: 200, data: { ok: true } };
    }
    if (opts.method === 'GET' && path === '/api/notes') {
      return {
        ok: true,
        status: 200,
        data: {
          notes: [
            {
              id: 'srv-del-1',
              clientId: 'deleted-1',
              url: 'https://example.com',
              plainText: 'Should stay deleted',
              updatedAt: '2026-01-01T11:00:00.000Z',
            },
          ],
        },
      };
    }
    return { ok: false, status: 500, data: {} };
  };

  const result = await runSync({ storage, apiFetch });
  assert.equal(result.ok, true);
  assert.equal(storage.snapshot().tombstones.length, 0);
  assert.equal(storage.snapshot().notes.length, 0);
  assert.ok(calls.includes('DELETE /api/notes/srv-del-1'));
});

test('mergeServerNotes never resurrects tombstones and queues server delete when serverId missing', () => {
  const { mergedNotes, serverIdsToDelete } = mergeServerNotes({
    localNotes: [],
    serverNotes: [
      { id: 'srv-99', clientId: 'c-99', url: 'https://example.com', plainText: 'Deleted offline' },
    ],
    tombstones: [{ clientId: 'c-99', serverId: null }],
    ownerUserId: 'user-1',
  });

  assert.equal(mergedNotes.length, 0);
  assert.deepEqual(serverIdsToDelete, [{ clientId: 'c-99', serverId: 'srv-99' }]);
});

test('last-write-wins conflict resolution keeps the more recent edit', () => {
  const localOlder = {
    clientId: 'c-1',
    serverId: 's-1',
    url: 'https://example.com',
    plainText: 'Older local edit',
    updatedAt: '2026-01-01T10:00:00.000Z',
    syncStatus: 'pending',
  };
  const serverNewer = {
    id: 's-1',
    clientId: 'c-1',
    url: 'https://example.com',
    plainText: 'Newer dashboard edit',
    backgroundColor: '#DDEBD3',
    updatedAt: '2026-01-01T11:00:00.000Z',
  };

  const res1 = mergeServerNotes({
    localNotes: [localOlder],
    serverNotes: [serverNewer],
    tombstones: [],
    ownerUserId: 'user-1',
  });
  assert.equal(res1.mergedNotes[0].plainText, 'Newer dashboard edit');
  assert.equal(res1.mergedNotes[0].syncStatus, 'synced');

  const localNewer = {
    ...localOlder,
    plainText: 'Newer local edit',
    updatedAt: '2026-01-01T12:00:00.000Z',
  };
  const res2 = mergeServerNotes({
    localNotes: [localNewer],
    serverNotes: [serverNewer],
    tombstones: [],
    ownerUserId: 'user-1',
  });
  assert.equal(res2.mergedNotes[0].plainText, 'Newer local edit');
  assert.equal(res2.mergedNotes[0].syncStatus, 'pending');
});

test('offline edit is saved locally and pushed via PUT once server comes back online', async () => {
  const storage = createMemoryStorage({
    notes: [
      {
        clientId: 'c-edit',
        serverId: 's-edit',
        ownerUserId: 'user-1',
        url: 'https://example.com',
        plainText: 'Edited offline',
        content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Edited offline' }] }] },
        drawing: { version: 1, strokes: [sampleStroke] },
        backgroundColor: '#D8E9F7',
        position: { x: 40, y: 50 },
        size: { width: 340, height: 320 },
        updatedAt: '2026-01-01T12:00:00.000Z',
        syncStatus: 'pending',
      },
    ],
  });

  // First attempt: server offline
  const offlineRes = await runSync({
    storage,
    apiFetch: async () => { throw new Error('ECONNREFUSED'); },
  });
  assert.equal(offlineRes.offline, true);
  assert.equal(offlineRes.pendingCount, 1);
  assert.equal(storage.snapshot().notes[0].syncStatus, 'pending');

  // Second attempt: server back online
  let sentBody = null;
  const onlineRes = await runSync({
    storage,
    apiFetch: async (path, opts) => {
      if (opts.method === 'PUT' && path === '/api/notes/s-edit') {
        sentBody = opts.body;
        return {
          ok: true,
          status: 200,
          data: { note: { id: 's-edit', ...opts.body, updatedAt: '2026-01-01T12:00:01.000Z' } },
        };
      }
      if (opts.method === 'GET' && path === '/api/notes') {
        return {
          ok: true,
          status: 200,
          data: { note: null, notes: [{ id: 's-edit', ...sentBody, updatedAt: '2026-01-01T12:00:01.000Z' }] },
        };
      }
      return { ok: false, status: 500, data: {} };
    },
  });

  assert.equal(onlineRes.ok, true);
  assert.equal(onlineRes.pendingCount, 0);
  assert.equal(storage.snapshot().notes[0].syncStatus, 'synced');
  assert.equal(sentBody.backgroundColor, '#D8E9F7');
  assert.equal(sentBody.drawing.strokes.length, 1);
  assert.deepEqual(sentBody.position, { x: 40, y: 50 });
  assert.deepEqual(sentBody.size, { width: 340, height: 320 });
});

test('401 session expiry keeps local notes safe and flags auth as expired', async () => {
  const storage = createMemoryStorage({
    notes: [
      {
        clientId: 'c-safe',
        url: 'https://example.com',
        plainText: 'Keep me safe',
        syncStatus: 'pending',
        updatedAt: '2026-01-01T12:00:00.000Z',
      },
    ],
  });

  const res = await runSync({
    storage,
    apiFetch: async () => ({ ok: false, status: 401, data: { error: 'Token expired' } }),
  });

  assert.equal(res.authExpired, true);
  assert.equal(storage.snapshot().auth.expired, true);
  assert.equal(storage.snapshot().auth.token, null);
  assert.equal(storage.snapshot().notes.length, 1);
  assert.equal(storage.snapshot().notes[0].plainText, 'Keep me safe');
});

test('drawing over server limit gets a clear message without blocking other notes', async () => {
  assert.equal(isDrawingLimitError(413, 'Payload too large'), true);
  assert.equal(isDrawingLimitError(400, 'Drawing exceeds max 15000 total points.'), true);

  const tooManyStrokes = Array.from({ length: MAX_DRAWING_STROKES + 1 }, (_, i) => ({
    ...sampleStroke,
    id: `s-${i}`,
  }));

  const storage = createMemoryStorage({
    notes: [
      {
        clientId: 'big-draw',
        url: 'https://example.com',
        drawing: { version: 1, strokes: tooManyStrokes },
        syncStatus: 'pending',
      },
      {
        clientId: 'normal-note',
        url: 'https://example.com',
        plainText: 'Normal note still syncs',
        syncStatus: 'pending',
      },
    ],
  });

  const res = await runSync({
    storage,
    apiFetch: async (path, opts) => {
      if (opts.method === 'POST') {
        return {
          ok: true,
          status: 201,
          data: { note: { id: 'srv-norm', ...opts.body, updatedAt: '2026-01-01T12:00:00.000Z' } },
        };
      }
      return {
        ok: true,
        status: 200,
        data: { notes: [{ id: 'srv-norm', clientId: 'normal-note', url: 'https://example.com', plainText: 'Normal note still syncs' }] },
      };
    },
  });

  const big = storage.snapshot().notes.find((n) => n.clientId === 'big-draw');
  const norm = storage.snapshot().notes.find((n) => n.clientId === 'normal-note');
  assert.equal(big.syncStatus, 'error');
  assert.ok(big.syncError.toLowerCase().includes('too large'));
  assert.equal(norm.syncStatus, 'synced');
  assert.equal(res.errorCount, 1);
});
