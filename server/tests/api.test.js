import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { Note } from '../src/models/Note.js';

const TEST_JWT_SECRET = 'test-jwt-secret-only-for-automated-tests';
const TEST_CLIENT_URL = 'http://localhost:5173';

const makeDoc = (text) => ({
  type: 'doc',
  content: text
    ? [{ type: 'paragraph', content: [{ type: 'text', text }] }]
    : [{ type: 'paragraph' }],
});

const sampleDrawing = {
  version: 1,
  strokes: [
    {
      id: 'stroke-1',
      tool: 'pen',
      color: '#2B2A27',
      size: 6,
      simulatePressure: false,
      points: [
        [10, 20, 0.4],
        [30, 35, 0.7],
        [60, 28, 0.6],
      ],
    },
  ],
};

let mongoServer;
let app;

before(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());
  await User.init();
  await Note.init();
  app = createApp({
    clientUrl: TEST_CLIENT_URL,
    jwtSecret: TEST_JWT_SECRET,
    authRateLimitMax: 100,
  });
});

after(async () => {
  await mongoose.disconnect();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

beforeEach(async () => {
  await User.deleteMany({});
  await Note.deleteMany({});
});

async function registerUser(name, email, password = 'password123') {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ name, email, password });
  assert.equal(res.status, 201);
  return { token: res.body.token, user: res.body.user };
}

describe('StickyDot backend API', () => {
  it('GET /api/health reports connected database', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.dbConnected, true);
  });

  it('registers, logs in, and returns current user without password', async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Asha', email: 'Asha@Example.com', password: 'secretPassword1' });
    assert.equal(reg.status, 201);
    assert.ok(reg.body.token);
    assert.equal(reg.body.user.email, 'asha@example.com');
    assert.equal(reg.body.user.password, undefined);

    // Duplicate email rejected
    const dup = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Asha Two', email: 'asha@example.com', password: 'secretPassword1' });
    assert.equal(dup.status, 409);

    // Wrong password rejected
    const badLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'asha@example.com', password: 'wrong-password' });
    assert.equal(badLogin.status, 401);

    // Correct login succeeds
    const login = await request(app)
      .post('/api/auth/login')
      .send({ email: 'asha@example.com', password: 'secretPassword1' });
    assert.equal(login.status, 200);
    assert.ok(login.body.token);

    // /me requires valid JWT
    const noAuth = await request(app).get('/api/auth/me');
    assert.equal(noAuth.status, 401);

    const me = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${login.body.token}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'asha@example.com');
  });

  it('creates a note with Step 4C defaults and normalizes URL', async () => {
    const { token } = await registerUser('Rohan', 'rohan@example.com');

    const res = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'client-uuid-1',
        url: 'https://en.wikipedia.org/wiki/Sticky_note?utm_source=test&gclid=123#History',
        pageTitle: 'Sticky note - Wikipedia',
        selectedText: 'pressure-sensitive adhesive',
        prefix: 'strip of re-adherable ',
        suffix: ' on the back',
        content: makeDoc('Remember this definition for the viva.'),
      });

    assert.equal(res.status, 201);
    assert.equal(res.body.duplicate, false);
    assert.equal(res.body.note.url, 'https://en.wikipedia.org/wiki/Sticky_note');
    assert.equal(res.body.note.backgroundColor, '#FFF3B8');
    assert.deepEqual(res.body.note.size, { width: 320, height: 300 });
    assert.equal(res.body.note.plainText, 'Remember this definition for the viva.');
  });

  it('returns existing note when create is retried with same clientId', async () => {
    const { token } = await registerUser('Meera', 'meera@example.com');

    const payload = {
      clientId: 'retry-uuid-42',
      url: 'https://example.com/article',
      selectedText: 'idempotency',
      content: makeDoc('First save'),
    };

    const first = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send(payload);
    assert.equal(first.status, 201);
    assert.equal(first.body.duplicate, false);

    const retry = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({ ...payload, content: makeDoc('Should not duplicate') });
    assert.equal(retry.status, 200);
    assert.equal(retry.body.duplicate, true);
    assert.equal(retry.body.note.id, first.body.note.id);

    const count = await Note.countDocuments({});
    assert.equal(count, 1);

    // Another user can safely use the same clientId independently
    const other = await registerUser('Dev', 'dev@example.com');
    const otherNote = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${other.token}`)
      .send(payload);
    assert.equal(otherNote.status, 201);
    assert.notEqual(otherNote.body.note.id, first.body.note.id);
  });

  it('allows drawing-only notes and rejects invalid drawings or blank notes', async () => {
    const { token } = await registerUser('Kavya', 'kavya@example.com');

    // Blank note (no text, no drawing) rejected
    const blank = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'blank-1',
        url: 'https://example.com',
        content: makeDoc(''),
        drawing: { version: 1, strokes: [] },
      });
    assert.equal(blank.status, 400);

    // Invalid drawing rejected
    const badDrawing = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'bad-draw-1',
        url: 'https://example.com',
        content: makeDoc(''),
        drawing: {
          version: 1,
          strokes: [{ tool: 'spraypaint', color: 'not-a-color', size: 99, points: [[0, 0]] }],
        },
      });
    assert.equal(badDrawing.status, 400);

    // Drawing-only note succeeds
    const validDrawingOnly = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'draw-only-1',
        url: 'https://example.com/canvas',
        pageTitle: 'Canvas Page',
        selectedText: 'sketch here',
        content: makeDoc(''),
        drawing: sampleDrawing,
        backgroundColor: '#D8E9F7',
      });
    assert.equal(validDrawingOnly.status, 201);
    assert.equal(validDrawingOnly.body.note.plainText, '');
    assert.equal(validDrawingOnly.body.note.drawing.strokes.length, 1);
  });

  it('supports URL filtering (incl. Google Search), colour filter, regex-safe search, and sorting', async () => {
    const { token } = await registerUser('Nikhil', 'nikhil@example.com');

    await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'n1',
        url: 'https://www.google.com/search?q=stickydot&oq=stickydot&gs_lcrp=xyz',
        pageTitle: 'Google Search',
        selectedText: 'StickyDot result',
        content: makeDoc('First note with special text (a+b)? [test]'),
        backgroundColor: '#FFF3B8',
      });

    await new Promise((r) => setTimeout(r, 20));

    await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'n2',
        url: 'https://example.com/docs',
        pageTitle: 'Docs',
        selectedText: 'Sky colour',
        content: makeDoc('Second note about React dashboard'),
        backgroundColor: '#D8E9F7',
      });

    // Google Search URL filter matches despite different noisy params
    const gRes = await request(app)
      .get('/api/notes')
      .query({ url: 'https://www.google.com/search?q=stickydot&ved=abc123&ei=999' })
      .set('Authorization', `Bearer ${token}`);
    assert.equal(gRes.status, 200);
    assert.equal(gRes.body.notes.length, 1);
    assert.equal(gRes.body.notes[0].clientId, 'n1');

    // Colour filter works by name and hex
    const cRes = await request(app)
      .get('/api/notes')
      .query({ color: 'sky' })
      .set('Authorization', `Bearer ${token}`);
    assert.equal(cRes.body.notes.length, 1);
    assert.equal(cRes.body.notes[0].clientId, 'n2');

    // Regex special characters are safely escaped in search
    const sRes = await request(app)
      .get('/api/notes')
      .query({ search: '(a+b)? [test]' })
      .set('Authorization', `Bearer ${token}`);
    assert.equal(sRes.status, 200);
    assert.equal(sRes.body.notes.length, 1);
    assert.equal(sRes.body.notes[0].clientId, 'n1');

    // Sorting newest vs oldest
    const newest = await request(app)
      .get('/api/notes?sort=newest')
      .set('Authorization', `Bearer ${token}`);
    assert.deepEqual(newest.body.notes.map((n) => n.clientId), ['n2', 'n1']);

    const oldest = await request(app)
      .get('/api/notes?sort=oldest')
      .set('Authorization', `Bearer ${token}`);
    assert.deepEqual(oldest.body.notes.map((n) => n.clientId), ['n1', 'n2']);
  });

  it('edits and deletes own notes while recalculating plainText', async () => {
    const { token } = await registerUser('Priya', 'priya@example.com');

    const created = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'edit-1',
        url: 'https://example.com/post',
        content: makeDoc('Original text'),
        drawing: sampleDrawing,
      });
    const noteId = created.body.note.id;

    // Update only text — drawing must stay untouched
    const updated = await request(app)
      .put(`/api/notes/${noteId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        content: makeDoc('Edited text'),
        backgroundColor: '#DDEBD3',
      });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.note.plainText, 'Edited text');
    assert.equal(updated.body.note.backgroundColor, '#DDEBD3');
    assert.equal(updated.body.note.drawing.strokes.length, 1);

    // Delete succeeds
    const del = await request(app)
      .delete(`/api/notes/${noteId}`)
      .set('Authorization', `Bearer ${token}`);
    assert.equal(del.status, 200);
    assert.equal(del.body.ok, true);

    const list = await request(app)
      .get('/api/notes')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(list.body.notes.length, 0);
  });

  it('prevents one user from reading, editing, or deleting another user note', async () => {
    const alice = await registerUser('Alice', 'alice@example.com');
    const bob = await registerUser('Bob', 'bob@example.com');

    const created = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${alice.token}`)
      .send({
        clientId: 'alice-secret-1',
        url: 'https://example.com/private',
        content: makeDoc('Alice private note'),
      });
    const aliceNoteId = created.body.note.id;

    // Bob's list does not include Alice's note
    const bobList = await request(app)
      .get('/api/notes')
      .set('Authorization', `Bearer ${bob.token}`);
    assert.equal(bobList.status, 200);
    assert.equal(bobList.body.notes.length, 0);

    // Bob cannot read Alice's note by ID
    const bobGet = await request(app)
      .get(`/api/notes/${aliceNoteId}`)
      .set('Authorization', `Bearer ${bob.token}`);
    assert.equal(bobGet.status, 404);

    // Bob cannot edit Alice's note
    const bobPut = await request(app)
      .put(`/api/notes/${aliceNoteId}`)
      .set('Authorization', `Bearer ${bob.token}`)
      .send({ content: makeDoc('Hacked by Bob') });
    assert.equal(bobPut.status, 404);

    // Bob cannot delete Alice's note
    const bobDel = await request(app)
      .delete(`/api/notes/${aliceNoteId}`)
      .set('Authorization', `Bearer ${bob.token}`);
    assert.equal(bobDel.status, 404);

    // Alice's note is completely untouched
    const aliceGet = await request(app)
      .get(`/api/notes/${aliceNoteId}`)
      .set('Authorization', `Bearer ${alice.token}`);
    assert.equal(aliceGet.status, 200);
    assert.equal(aliceGet.body.note.plainText, 'Alice private note');
  });

  it('rate limits repeated login/register attempts and enforces CORS allowlist', async () => {
    const limitedApp = createApp({
      clientUrl: TEST_CLIENT_URL,
      jwtSecret: TEST_JWT_SECRET,
      authRateLimitMax: 2,
    });

    await request(limitedApp).post('/api/auth/login').send({ email: 'a@b.com', password: 'wrong' });
    await request(limitedApp).post('/api/auth/login').send({ email: 'a@b.com', password: 'wrong' });
    const third = await request(limitedApp)
      .post('/api/auth/login')
      .send({ email: 'a@b.com', password: 'wrong' });
    assert.equal(third.status, 429);

    const allowedCors = await request(limitedApp)
      .get('/api/health')
      .set('Origin', TEST_CLIENT_URL);
    assert.equal(allowedCors.headers['access-control-allow-origin'], TEST_CLIENT_URL);

    const extCors = await request(limitedApp)
      .get('/api/health')
      .set('Origin', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop');
    assert.equal(
      extCors.headers['access-control-allow-origin'],
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
    );

    const blockedCors = await request(limitedApp)
      .get('/api/health')
      .set('Origin', 'https://evil-site.example');
    assert.equal(blockedCors.status, 403);
  });

  it('keeps the newer server edit when an older offline edit arrives', async () => {
    const { token } = await registerUser('Sara', 'sara@example.com');
    const created = await request(app)
      .post('/api/notes')
      .set('Authorization', `Bearer ${token}`)
      .send({
        clientId: 'conflict-1',
        url: 'https://example.com/conflict',
        content: makeDoc('Latest server edit'),
      });
    const noteId = created.body.note.id;
    const serverUpdatedAt = new Date(created.body.note.updatedAt);
    const olderClientTime = new Date(serverUpdatedAt.getTime() - 60_000).toISOString();

    const stalePut = await request(app)
      .put(`/api/notes/${noteId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        content: makeDoc('Stale offline edit'),
        updatedAt: olderClientTime,
      });

    assert.equal(stalePut.status, 200);
    assert.equal(stalePut.body.conflict, true);
    assert.equal(stalePut.body.kept, 'server');
    assert.equal(stalePut.body.note.plainText, 'Latest server edit');
  });
});
