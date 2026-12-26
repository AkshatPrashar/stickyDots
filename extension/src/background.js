import { API_URL } from './config.js';
import { normalizeUrl } from './url.js';
import { getNoteTheme } from './constants.js';
import { normalizeDrawing } from './drawing.js';
import { extractPlainTextFromDoc } from './docUtils.js';
import { getDrawingLimitMessage, runSync } from './sync.js';

const KEYS = {
  NOTES: 'stickydot_notes',
  TOMBSTONES: 'stickydot_deleted_queue',
  AUTH: 'stickydot_auth',
  OWNER_ID: 'stickydot_owner_id',
  PENDING_UPLOAD: 'stickydot_pending_upload',
  DISABLED_SITES: 'stickydot_disabled_sites',
  SYNC_META: 'stickydot_sync_meta',
};

const SYNC_ALARM_NAME = 'stickydot_sync_retry';

// Lock chrome.storage.local so only trusted extension contexts (background/popup)
// can read or write it. Content scripts can never read the JWT directly.
async function restrictStorageAccess() {
  if (chrome.storage?.local?.setAccessLevel) {
    await chrome.storage.local.setAccessLevel({
      accessLevel: 'TRUSTED_CONTEXTS',
    });
  }
}

function ensureSyncAlarm() {
  if (chrome.alarms?.create) {
    chrome.alarms.create(SYNC_ALARM_NAME, { periodInMinutes: 1 });
  }
}

restrictStorageAccess();
ensureSyncAlarm();

chrome.runtime.onInstalled.addListener(() => {
  restrictStorageAccess();
  ensureSyncAlarm();
});

chrome.runtime.onStartup.addListener(() => {
  restrictStorageAccess();
  ensureSyncAlarm();
  triggerSync();
});

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name === SYNC_ALARM_NAME) {
    triggerSync();
  }
});

// --- Storage helpers (only used inside background service worker) ---
const storage = {
  async getNotes() {
    const res = await chrome.storage.local.get(KEYS.NOTES);
    return Array.isArray(res[KEYS.NOTES]) ? res[KEYS.NOTES] : [];
  },
  async setNotes(notes) {
    await chrome.storage.local.set({ [KEYS.NOTES]: notes });
  },
  async getTombstones() {
    const res = await chrome.storage.local.get(KEYS.TOMBSTONES);
    return Array.isArray(res[KEYS.TOMBSTONES]) ? res[KEYS.TOMBSTONES] : [];
  },
  async setTombstones(tombstones) {
    await chrome.storage.local.set({ [KEYS.TOMBSTONES]: tombstones });
  },
  async getAuth() {
    const res = await chrome.storage.local.get(KEYS.AUTH);
    return res[KEYS.AUTH] || null;
  },
  async setAuth(auth) {
    if (!auth) {
      await chrome.storage.local.remove(KEYS.AUTH);
    } else {
      await chrome.storage.local.set({ [KEYS.AUTH]: auth });
    }
  },
  async getOwnerId() {
    const res = await chrome.storage.local.get(KEYS.OWNER_ID);
    return res[KEYS.OWNER_ID] || null;
  },
  async setOwnerId(ownerId) {
    if (!ownerId) {
      await chrome.storage.local.remove(KEYS.OWNER_ID);
    } else {
      await chrome.storage.local.set({ [KEYS.OWNER_ID]: ownerId });
    }
  },
  async getPendingUpload() {
    const res = await chrome.storage.local.get(KEYS.PENDING_UPLOAD);
    return Array.isArray(res[KEYS.PENDING_UPLOAD]) ? res[KEYS.PENDING_UPLOAD] : [];
  },
  async setPendingUpload(notes) {
    if (!notes || notes.length === 0) {
      await chrome.storage.local.remove(KEYS.PENDING_UPLOAD);
    } else {
      await chrome.storage.local.set({ [KEYS.PENDING_UPLOAD]: notes });
    }
  },
  async getDisabledSites() {
    const res = await chrome.storage.local.get(KEYS.DISABLED_SITES);
    return Array.isArray(res[KEYS.DISABLED_SITES]) ? res[KEYS.DISABLED_SITES] : [];
  },
  async setDisabledSites(sites) {
    await chrome.storage.local.set({ [KEYS.DISABLED_SITES]: sites });
  },
  async getSyncMeta() {
    const res = await chrome.storage.local.get(KEYS.SYNC_META);
    return res[KEYS.SYNC_META] || { offline: false, pendingCount: 0, errorCount: 0, lastSyncedAt: null };
  },
  async setSyncMeta(partial) {
    const prev = await storage.getSyncMeta();
    const next = {
      ...prev,
      ...partial,
      lastSyncedAt: partial.lastSyncedAt !== undefined ? partial.lastSyncedAt : prev.lastSyncedAt,
    };
    await chrome.storage.local.set({ [KEYS.SYNC_META]: next });
  },
};

// --- HTTP helper (ALL API requests live here in the service worker) ---
async function apiFetch(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  return {
    ok: response.ok,
    status: response.status,
    data,
  };
}

let syncInFlight = null;

async function triggerSync() {
  if (syncInFlight) return syncInFlight;
  syncInFlight = runSync({ storage, apiFetch })
    .then(async (result) => {
      if (result.syncedCount > 0) {
        await broadcastToTabs({ type: 'NOTES_UPDATED' });
      }
      return result;
    })
    .finally(() => {
      syncInFlight = null;
    });
  return syncInFlight;
}

async function broadcastToTabs(message) {
  if (!chrome.tabs?.query) return;
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id) continue;
      chrome.tabs.sendMessage(tab.id, message).catch(() => {
        // Ignore tabs without our content script (e.g. chrome:// pages).
      });
    }
  } catch {
    // Ignore broadcast failures.
  }
}

async function getUnsyncedCount() {
  const notes = await storage.getNotes();
  const tombstones = await storage.getTombstones();
  const pendingNotes = notes.filter(
    (n) => n.syncStatus === 'pending' || n.syncStatus === 'error'
  ).length;
  return pendingNotes + tombstones.length;
}

async function buildAuthStatus() {
  const auth = await storage.getAuth();
  const pendingUpload = await storage.getPendingUpload();
  const meta = await storage.getSyncMeta();
  const notes = await storage.getNotes();
  const tombstones = await storage.getTombstones();
  const pendingCount =
    notes.filter((n) => n.syncStatus === 'pending').length + tombstones.length;
  const errorCount = notes.filter((n) => n.syncStatus === 'error').length;

  return {
    ok: true,
    loggedIn: Boolean(auth && auth.token && !auth.expired),
    expired: Boolean(auth?.expired),
    user: auth?.user || null,
    pendingUploadCount: pendingUpload.length,
    unsyncedCount: pendingCount + errorCount,
    pendingCount,
    errorCount,
    offline: Boolean(meta.offline),
    lastSyncedAt: meta.lastSyncedAt || null,
  };
}

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return '';
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) {
    return false;
  }

  handleMessage(message)
    .then(sendResponse)
    .catch((err) => {
      console.error('[StickyDot background]', err);
      sendResponse({ ok: false, error: err.message || 'Background error' });
    });

  // Keep sendResponse open for async work.
  return true;
});

async function handleAuthSuccess(authData) {
  const newUser = authData.user;
  const newToken = authData.token;
  const prevOwnerId = await storage.getOwnerId();
  const existingNotes = await storage.getNotes();
  const existingPendingUpload = await storage.getPendingUpload();

  // Separate guest notes created before logging in from any previous account's notes.
  const guestNotes = existingNotes.filter((n) => !n.ownerUserId);

  if (prevOwnerId && prevOwnerId !== newUser.id) {
    // Different user logged in: never show the previous user's notes.
    await storage.setNotes([]);
    await storage.setTombstones([]);
    await storage.setPendingUpload(guestNotes);
  } else if (!prevOwnerId) {
    // First login: offer to upload existing local/guest notes instead of auto-uploading them.
    const combinedGuest = existingPendingUpload.length > 0 ? existingPendingUpload : guestNotes;
    await storage.setPendingUpload(combinedGuest);
    await storage.setNotes([]);
    await storage.setTombstones([]);
  }
  // If prevOwnerId === newUser.id (e.g. re-login after session expiry),
  // keep all local unsynced notes and tombstones intact!

  await storage.setOwnerId(newUser.id);
  await storage.setAuth({ token: newToken, user: newUser, expired: false });

  await triggerSync();
  await broadcastToTabs({ type: 'NOTES_UPDATED' });
  return buildAuthStatus();
}

async function handleMessage(message) {
  if (message.type === 'GET_SITE_ENABLED') {
    const host = getHostname(message.url || '');
    const disabled = await storage.getDisabledSites();
    return { ok: true, hostname: host, enabled: !host || !disabled.includes(host) };
  }

  if (message.type === 'SET_SITE_ENABLED') {
    const host = String(message.hostname || '').trim().toLowerCase();
    if (!host) return { ok: false, error: 'Missing hostname.' };
    const disabled = new Set(await storage.getDisabledSites());
    if (message.enabled) {
      disabled.delete(host);
    } else {
      disabled.add(host);
    }
    await storage.setDisabledSites(Array.from(disabled));
    if (message.tabId) {
      chrome.tabs
        .sendMessage(message.tabId, {
          type: 'SITE_ENABLED_CHANGED',
          enabled: Boolean(message.enabled),
        })
        .catch(() => {});
    }
    return { ok: true, hostname: host, enabled: Boolean(message.enabled) };
  }

  if (message.type === 'GET_AUTH_STATE') {
    return buildAuthStatus();
  }

  if (message.type === 'REGISTER') {
    try {
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        body: {
          name: message.name,
          email: message.email,
          password: message.password,
        },
      });
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Could not create account.' };
      }
      return await handleAuthSuccess(res.data);
    } catch {
      return { ok: false, error: 'Server is offline. Start the backend and try again.' };
    }
  }

  if (message.type === 'LOGIN') {
    try {
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: {
          email: message.email,
          password: message.password,
        },
      });
      if (!res.ok) {
        return { ok: false, error: res.data?.error || 'Invalid email or password.' };
      }
      return await handleAuthSuccess(res.data);
    } catch {
      return { ok: false, error: 'Server is offline. Start the backend and try again.' };
    }
  }

  if (message.type === 'UPLOAD_LOCAL_NOTES') {
    const auth = await storage.getAuth();
    if (!auth || !auth.token || auth.expired) {
      return { ok: false, error: 'Please log in first.' };
    }
    const pendingUpload = await storage.getPendingUpload();
    if (pendingUpload.length === 0) {
      return buildAuthStatus();
    }

    const currentNotes = await storage.getNotes();
    const existingIds = new Set(currentNotes.map((n) => n.clientId));
    const ownerUserId = auth.user?.id || null;

    const toAdd = pendingUpload
      .filter((n) => n && n.clientId && !existingIds.has(n.clientId))
      .map((n) => {
        const theme = getNoteTheme(n.backgroundColor || n.color);
        return {
          ...n,
          ownerUserId,
          url: normalizeUrl(n.url),
          backgroundColor: theme.bg,
          color: theme.dot,
          drawing: normalizeDrawing(n.drawing),
          syncStatus: 'pending',
          syncError: null,
          updatedAt: n.updatedAt || new Date().toISOString(),
        };
      });

    await storage.setNotes([...currentNotes, ...toAdd]);
    await storage.setPendingUpload([]);
    await triggerSync();
    await broadcastToTabs({ type: 'NOTES_UPDATED' });
    return buildAuthStatus();
  }

  if (message.type === 'DISCARD_LOCAL_NOTES') {
    await storage.setPendingUpload([]);
    return buildAuthStatus();
  }

  if (message.type === 'LOGOUT') {
    // Clear the signed-in user's cached notes and tombstones so the next user
    // never sees them. Popup warns first if unsyncedCount > 0.
    await storage.setAuth(null);
    await storage.setNotes([]);
    await storage.setTombstones([]);
    await storage.setOwnerId(null);
    await storage.setPendingUpload([]);
    await storage.setSyncMeta({ offline: false, pendingCount: 0, errorCount: 0, lastSyncedAt: null });
    await broadcastToTabs({ type: 'NOTES_UPDATED' });
    return buildAuthStatus();
  }

  if (message.type === 'SYNC_NOW') {
    const syncResult = await triggerSync();
    const status = await buildAuthStatus();
    return { ...status, syncResult };
  }

  if (message.type === 'GET_NOTES') {
    const notes = await storage.getNotes();
    if (!message.url) {
      return { ok: true, notes };
    }

    const targetUrl = normalizeUrl(message.url);
    const filtered = notes.filter((note) => normalizeUrl(note.url) === targetUrl);
    return { ok: true, notes: filtered };
  }

  if (message.type === 'SAVE_NOTE') {
    const incoming = message.note;
    if (!incoming || !incoming.clientId) {
      return { ok: false, error: 'Note must include a clientId' };
    }

    const auth = await storage.getAuth();
    const notes = await storage.getNotes();
    const existingIndex = notes.findIndex((item) => item.clientId === incoming.clientId);
    const existing = existingIndex >= 0 ? notes[existingIndex] : null;

    const now = new Date().toISOString();
    const content =
      incoming.content && typeof incoming.content === 'object'
        ? incoming.content
        : existing?.content || null;
    const plainText = content
      ? extractPlainTextFromDoc(content)
      : incoming.plainText ?? incoming.text ?? existing?.plainText ?? existing?.text ?? '';
    const drawing = normalizeDrawing(
      incoming.drawing !== undefined ? incoming.drawing : existing?.drawing
    );
    const theme = getNoteTheme(
      incoming.backgroundColor || existing?.backgroundColor || incoming.color || existing?.color
    );

    const limitMessage = getDrawingLimitMessage(drawing);

    const savedNote = {
      ...(existing || {}),
      ...incoming,
      ownerUserId: auth?.user?.id || existing?.ownerUserId || null,
      serverId: existing?.serverId || incoming.serverId || null,
      url: normalizeUrl(incoming.url || existing?.url || ''),
      pageTitle: incoming.pageTitle ?? existing?.pageTitle ?? '',
      selectedText: incoming.selectedText ?? existing?.selectedText ?? '',
      prefix: incoming.prefix ?? existing?.prefix ?? '',
      suffix: incoming.suffix ?? existing?.suffix ?? '',
      content,
      plainText,
      text: plainText,
      drawing,
      backgroundColor: theme.bg,
      color: theme.dot,
      position: incoming.position !== undefined ? incoming.position : existing?.position || null,
      size: incoming.size || existing?.size || null,
      createdAt: existing?.createdAt || incoming.createdAt || now,
      updatedAt: now,
      syncStatus: limitMessage ? 'error' : 'pending',
      syncError: limitMessage || null,
    };

    if (existingIndex >= 0) {
      notes[existingIndex] = savedNote;
    } else {
      notes.push(savedNote);
    }

    await storage.setNotes(notes);

    // If logged in (and not expired) and drawing isn't over the size limit, sync right away.
    if (auth && auth.token && !auth.expired && !limitMessage) {
      const syncResult = await triggerSync();
      const refreshedNotes = await storage.getNotes();
      const refreshed = refreshedNotes.find((n) => n.clientId === savedNote.clientId) || savedNote;
      return {
        ok: true,
        note: refreshed,
        offline: Boolean(syncResult.offline),
        authExpired: Boolean(syncResult.authExpired),
      };
    }

    return {
      ok: true,
      note: savedNote,
      offline: false,
      authExpired: Boolean(auth?.expired),
      localOnly: !auth,
    };
  }

  if (message.type === 'DELETE_NOTE') {
    if (!message.clientId) {
      return { ok: false, error: 'clientId is required' };
    }

    const auth = await storage.getAuth();
    const notes = await storage.getNotes();
    const target = notes.find((item) => item.clientId === message.clientId);
    const remaining = notes.filter((item) => item.clientId !== message.clientId);
    await storage.setNotes(remaining);

    // If logged in (or note belonged to an account / server), record a tombstone
    // so an offline delete is retried and never comes back.
    if (auth || target?.serverId || target?.ownerUserId) {
      const tombstones = await storage.getTombstones();
      if (!tombstones.some((t) => t.clientId === message.clientId)) {
        tombstones.push({
          clientId: message.clientId,
          serverId: target?.serverId || null,
          deletedAt: new Date().toISOString(),
        });
        await storage.setTombstones(tombstones);
      }

      if (auth && auth.token && !auth.expired) {
        await triggerSync();
      }
    }

    return { ok: true };
  }

  if (message.type === 'GET_UNSYNCED_COUNT') {
    return { ok: true, count: await getUnsyncedCount() };
  }

  return { ok: false, error: `Unknown message type: ${message.type}` };
}
