import popupStyles from './popup.css?inline';
import { normalizeUrl } from './url.js';
import { extractPlainTextFromDoc } from './docUtils.js';
import { hasDrawingStrokes } from './drawing.js';
import { getNoteTheme } from './constants.js';
import { createLucideIcon } from './icons.js';

const styleEl = document.createElement('style');
styleEl.textContent = popupStyles;
document.head.appendChild(styleEl);

const summaryEl = document.getElementById('summary');
const siteSection = document.getElementById('site-section');
const authSection = document.getElementById('auth-section');
const uploadSection = document.getElementById('upload-section');
const contentEl = document.getElementById('content');

let authTab = 'login'; // 'login' | 'register'
let authState = null;
let currentTab = null;
let logoutConfirmOpen = false;
let authError = '';

function sendToBackground(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function sendToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

function makeButton(className, text) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  return btn;
}

function showMessage(text) {
  contentEl.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'popup-message';
  p.textContent = text;
  contentEl.appendChild(p);
}

async function renderSiteToggle() {
  if (!currentTab || !currentTab.url || !/^https?:\/\//i.test(currentTab.url)) {
    siteSection.hidden = true;
    return;
  }

  const res = await sendToBackground({
    type: 'GET_SITE_ENABLED',
    url: currentTab.url,
  });
  if (!res || !res.ok || !res.hostname) {
    siteSection.hidden = true;
    return;
  }

  siteSection.hidden = false;
  siteSection.innerHTML = '';

  const row = document.createElement('div');
  row.className = 'site-row';

  const label = document.createElement('span');
  label.className = 'site-label';
  label.textContent = res.enabled
    ? `Active on ${res.hostname}`
    : `Paused on ${res.hostname}`;

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'switch-btn';
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(Boolean(res.enabled)));
  toggle.setAttribute('aria-label', `Enable StickyDot on ${res.hostname}`);
  const thumb = document.createElement('span');
  thumb.className = 'switch-thumb';
  toggle.appendChild(thumb);

  toggle.addEventListener('click', async () => {
    const nextEnabled = toggle.getAttribute('aria-checked') !== 'true';
    await sendToBackground({
      type: 'SET_SITE_ENABLED',
      hostname: res.hostname,
      enabled: nextEnabled,
      tabId: currentTab.id,
    });
    await renderSiteToggle();
    await refreshPageNotes();
  });

  row.append(label, toggle);
  siteSection.appendChild(row);
}

function renderUploadPrompt() {
  const count = authState?.pendingUploadCount || 0;
  if (!authState?.loggedIn || count === 0) {
    uploadSection.hidden = true;
    uploadSection.innerHTML = '';
    return;
  }

  uploadSection.hidden = false;
  uploadSection.innerHTML = '';

  const text = document.createElement('p');
  text.className = 'upload-text';
  text.textContent =
    count === 1
      ? 'You have 1 local note. Upload it to your account?'
      : `You have ${count} local notes. Upload them to your account?`;

  const row = document.createElement('div');
  row.className = 'action-row';

  const uploadBtn = makeButton('btn btn-primary', 'Upload notes');
  const skipBtn = makeButton('btn btn-quiet', 'Skip');

  uploadBtn.addEventListener('click', async () => {
    uploadBtn.disabled = true;
    skipBtn.disabled = true;
    authState = await sendToBackground({ type: 'UPLOAD_LOCAL_NOTES' });
    renderAuth();
    renderUploadPrompt();
    await refreshPageNotes();
  });

  skipBtn.addEventListener('click', async () => {
    authState = await sendToBackground({ type: 'DISCARD_LOCAL_NOTES' });
    renderUploadPrompt();
  });

  row.append(uploadBtn, skipBtn);
  uploadSection.append(text, row);
}

function renderAuth() {
  authSection.innerHTML = '';

  if (authState?.loggedIn && authState.user) {
    const top = document.createElement('div');
    top.className = 'account-top';

    const info = document.createElement('div');
    const nameEl = document.createElement('p');
    nameEl.className = 'account-name';
    nameEl.textContent = authState.user.name || 'Account';
    const emailEl = document.createElement('p');
    emailEl.className = 'account-email';
    emailEl.textContent = authState.user.email || '';
    info.append(nameEl, emailEl);

    const logoutBtn = makeButton('btn btn-quiet', 'Log out');
    logoutBtn.addEventListener('click', async () => {
      if ((authState.unsyncedCount || 0) > 0) {
        logoutConfirmOpen = true;
        renderAuth();
        return;
      }
      authState = await sendToBackground({ type: 'LOGOUT' });
      logoutConfirmOpen = false;
      renderAuth();
      renderUploadPrompt();
      await refreshPageNotes();
    });

    top.append(info, logoutBtn);

    const syncRow = document.createElement('div');
    syncRow.className = 'sync-row';

    const syncText = document.createElement('span');
    syncText.className = 'sync-status';
    if (authState.errorCount > 0) {
      syncText.classList.add('is-warn');
      syncText.textContent = `${authState.errorCount} not synced (limit)`;
    } else if (authState.offline) {
      syncText.classList.add('is-warn');
      syncText.textContent =
        authState.pendingCount > 0
          ? `Offline · ${authState.pendingCount} not synced`
          : 'Server offline';
    } else if (authState.pendingCount > 0) {
      syncText.classList.add('is-warn');
      syncText.textContent = `${authState.pendingCount} not synced`;
    } else {
      syncText.textContent = 'All notes synced';
    }

    const syncBtn = makeButton('btn btn-quiet', 'Sync now');
    syncBtn.addEventListener('click', async () => {
      syncBtn.disabled = true;
      syncBtn.textContent = 'Syncing...';
      authState = await sendToBackground({ type: 'SYNC_NOW' });
      renderAuth();
      renderUploadPrompt();
      await refreshPageNotes();
    });

    syncRow.append(syncText, syncBtn);
    authSection.append(top, syncRow);

    if (logoutConfirmOpen) {
      const box = document.createElement('div');
      box.className = 'confirm-box';
      const msg = document.createElement('p');
      const count = authState.unsyncedCount || 0;
      msg.textContent = `You have ${count} unsynced change${count === 1 ? '' : 's'}. Logging out clears them from this browser.`;
      const btns = document.createElement('div');
      btns.className = 'action-row';
      const cancelBtn = makeButton('btn btn-quiet', 'Cancel');
      const confirmBtn = makeButton('btn btn-danger', 'Log out anyway');

      cancelBtn.addEventListener('click', () => {
        logoutConfirmOpen = false;
        renderAuth();
      });
      confirmBtn.addEventListener('click', async () => {
        authState = await sendToBackground({ type: 'LOGOUT' });
        logoutConfirmOpen = false;
        renderAuth();
        renderUploadPrompt();
        await refreshPageNotes();
      });

      btns.append(cancelBtn, confirmBtn);
      box.append(msg, btns);
      authSection.appendChild(box);
    }

    return;
  }

  // Logged out or session expired
  if (authState?.expired) {
    const notice = document.createElement('p');
    notice.className = 'notice notice-warn';
    notice.textContent = authState.user?.email
      ? `Your session expired for ${authState.user.email}. Log in again to sync — your local notes are safe.`
      : 'Your session expired. Log in again to sync — your local notes are safe.';
    authSection.appendChild(notice);
  }

  const tabs = document.createElement('div');
  tabs.className = 'tab-row';
  const loginTab = makeButton(
    `tab-btn ${authTab === 'login' ? 'is-active' : ''}`,
    'Log in'
  );
  const regTab = makeButton(
    `tab-btn ${authTab === 'register' ? 'is-active' : ''}`,
    'Register'
  );
  loginTab.addEventListener('click', () => {
    authTab = 'login';
    authError = '';
    renderAuth();
  });
  regTab.addEventListener('click', () => {
    authTab = 'register';
    authError = '';
    renderAuth();
  });
  tabs.append(loginTab, regTab);
  authSection.appendChild(tabs);

  const form = document.createElement('form');
  form.className = 'auth-form';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'text-input';
  nameInput.placeholder = 'Your name';
  nameInput.autocomplete = 'name';

  if (authTab === 'register') {
    nameInput.required = true;
    form.appendChild(nameInput);
  }

  const emailInput = document.createElement('input');
  emailInput.type = 'email';
  emailInput.className = 'text-input';
  emailInput.placeholder = 'Email';
  emailInput.autocomplete = 'email';
  emailInput.required = true;
  if (authState?.user?.email) {
    emailInput.value = authState.user.email;
  }

  const passwordInput = document.createElement('input');
  passwordInput.type = 'password';
  passwordInput.className = 'text-input';
  passwordInput.placeholder = authTab === 'register' ? 'Password (min 6 chars)' : 'Password';
  passwordInput.autocomplete = authTab === 'register' ? 'new-password' : 'current-password';
  passwordInput.required = true;
  if (authTab === 'register') passwordInput.minLength = 6;

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn btn-primary';
  submitBtn.textContent = authTab === 'register' ? 'Create account' : 'Log in';

  form.append(emailInput, passwordInput, submitBtn);

  if (authError) {
    const errP = document.createElement('p');
    errP.className = 'notice notice-error';
    errP.textContent = authError;
    form.appendChild(errP);
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    authError = '';
    submitBtn.disabled = true;
    submitBtn.textContent = authTab === 'register' ? 'Creating...' : 'Logging in...';

    const res = await sendToBackground(
      authTab === 'register'
        ? {
            type: 'REGISTER',
            name: nameInput.value.trim(),
            email: emailInput.value.trim(),
            password: passwordInput.value,
          }
        : {
            type: 'LOGIN',
            email: emailInput.value.trim(),
            password: passwordInput.value,
          }
    );

    if (!res || !res.ok) {
      authError = res?.error || 'Authentication failed.';
      renderAuth();
      return;
    }

    authState = res;
    authError = '';
    renderAuth();
    renderUploadPrompt();
    await refreshPageNotes();
  });

  authSection.appendChild(form);
}

function renderUnfoundNotes(tabId, unfoundNotes, totalCount) {
  summaryEl.textContent = totalCount === 1 ? '1 note' : `${totalCount} notes`;
  contentEl.innerHTML = '';

  if (totalCount === 0) {
    showMessage(
      authState?.loggedIn
        ? 'Select text on this page to add a sticky note.'
        : 'You can use notes locally or log in above to sync.'
    );
    return;
  }

  if (unfoundNotes.length === 0) {
    showMessage('All notes for this page are shown as dots.');
    return;
  }

  const label = document.createElement('h2');
  label.className = 'section-label';
  label.textContent = `Text not found (${unfoundNotes.length})`;
  contentEl.appendChild(label);

  const list = document.createElement('div');
  list.className = 'note-list';

  for (const note of unfoundNotes) {
    const theme = getNoteTheme(note.backgroundColor || note.color);
    const item = document.createElement('div');
    item.className = 'note-item';
    item.style.background = theme.bg;

    const top = document.createElement('div');
    top.className = 'note-item-top';

    const badges = document.createElement('div');
    badges.className = 'badge-group';

    const badge = document.createElement('span');
    badge.className = 'badge';
    const badgeDot = document.createElement('span');
    badgeDot.className = 'badge-dot';
    badgeDot.style.background = theme.dot;
    const badgeText = document.createElement('span');
    badgeText.textContent = 'Text not found';
    badge.append(badgeDot, badgeText);
    badges.appendChild(badge);

    if (authState?.loggedIn && note.syncStatus && note.syncStatus !== 'synced') {
      const syncBadge = document.createElement('span');
      syncBadge.className = 'badge badge-warn';
      syncBadge.textContent = 'Not synced';
      badges.appendChild(syncBadge);
    }

    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'delete-btn';
    deleteBtn.title = 'Delete note';
    deleteBtn.setAttribute('aria-label', 'Delete note');
    deleteBtn.appendChild(createLucideIcon('trash', 15));
    deleteBtn.addEventListener('click', async () => {
      deleteBtn.disabled = true;
      const result = await sendToBackground({
        type: 'DELETE_NOTE',
        clientId: note.clientId,
      });
      if (!result || !result.ok) {
        deleteBtn.disabled = false;
        return;
      }
      try {
        await sendToTab(tabId, {
          type: 'NOTE_DELETED',
          clientId: note.clientId,
        });
      } catch {
        // Content script may not be active on this tab.
      }
      authState = await sendToBackground({ type: 'GET_AUTH_STATE' });
      renderAuth();
      await refreshPageNotes();
    });

    top.append(badges, deleteBtn);

    const quote = document.createElement('p');
    quote.className = 'note-quote';
    quote.textContent = note.selectedText ? `"${note.selectedText}"` : '(no selected text)';

    const text = document.createElement('p');
    text.className = 'note-text';
    text.textContent =
      note.plainText ||
      extractPlainTextFromDoc(note.content) ||
      note.text ||
      (hasDrawingStrokes(note.drawing) ? 'Drawing note' : '');

    item.append(top, quote, text);

    if (note.syncError) {
      const errNote = document.createElement('p');
      errNote.className = 'note-sync-error';
      errNote.textContent = note.syncError;
      item.appendChild(errNote);
    }

    list.appendChild(item);
  }

  contentEl.appendChild(list);
}

async function refreshPageNotes() {
  if (!currentTab || !currentTab.id || !currentTab.url || !/^https?:\/\//i.test(currentTab.url)) {
    summaryEl.textContent = '';
    showMessage("StickyDot doesn't run on this page.");
    return;
  }

  const pageUrl = normalizeUrl(currentTab.url);
  const notesResponse = await sendToBackground({
    type: 'GET_NOTES',
    url: pageUrl,
  });

  if (!notesResponse || !notesResponse.ok) {
    summaryEl.textContent = 'Error';
    showMessage(notesResponse?.error || 'Could not load notes.');
    return;
  }

  const pageNotes = Array.isArray(notesResponse.notes) ? notesResponse.notes : [];

  let unfoundIds = new Set();
  try {
    const tabStatus = await sendToTab(currentTab.id, { type: 'GET_TAB_STATUS' });
    if (tabStatus?.ok && tabStatus.siteEnabled === false) {
      summaryEl.textContent = 'Paused';
      showMessage('StickyDot is turned off for this site.');
      return;
    }
    if (tabStatus && tabStatus.ok && Array.isArray(tabStatus.unfoundClientIds)) {
      unfoundIds = new Set(tabStatus.unfoundClientIds);
    }
  } catch {
    summaryEl.textContent = pageNotes.length === 1 ? '1 note' : `${pageNotes.length} notes`;
    showMessage(
      pageNotes.length > 0
        ? 'Reload this page so StickyDot can restore your dots.'
        : 'Reload this page to use StickyDot here.'
    );
    return;
  }

  const unfoundNotes = pageNotes.filter((note) => unfoundIds.has(note.clientId));
  renderUnfoundNotes(currentTab.id, unfoundNotes, pageNotes.length);
}

async function initPopup() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentTab = tab || null;

    authState = await sendToBackground({ type: 'GET_AUTH_STATE' });
    await renderSiteToggle();
    renderAuth();
    renderUploadPrompt();
    await refreshPageNotes();
  } catch (err) {
    summaryEl.textContent = 'Error';
    showMessage(err.message || 'Something went wrong.');
  }
}

initPopup();
