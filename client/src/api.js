const API_URL = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '');
const TOKEN_KEY = 'stickydot_dashboard_token';

export function getStoredToken() {
  try {
    return window.localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      window.localStorage.setItem(TOKEN_KEY, token);
    } else {
      window.localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export class ApiError extends Error {
  constructor(message, { status = 0, offline = false, authExpired = false } = {}) {
    super(message);
    this.status = status;
    this.offline = offline;
    this.authExpired = authExpired;
  }
}

async function apiFetch(path, { method = 'GET', token, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('Could not reach the server. Make sure the backend is running.', {
      offline: true,
    });
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (response.status === 401 && token) {
    throw new ApiError(data?.error || 'Your session expired. Please log in again.', {
      status: 401,
      authExpired: true,
    });
  }

  if (!response.ok) {
    throw new ApiError(data?.error || 'Something went wrong. Please try again.', {
      status: response.status,
    });
  }

  return data;
}

export function registerUser({ name, email, password }) {
  return apiFetch('/api/auth/register', {
    method: 'POST',
    body: { name, email, password },
  });
}

export function loginUser({ email, password }) {
  return apiFetch('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
}

export function fetchCurrentUser(token) {
  return apiFetch('/api/auth/me', { token });
}

export function fetchNotes(token, { search, color, sort } = {}) {
  const params = new URLSearchParams();
  if (search && search.trim()) params.set('search', search.trim());
  if (color && color !== 'all') params.set('color', color);
  if (sort) params.set('sort', sort);
  const query = params.toString();
  return apiFetch(`/api/notes${query ? `?${query}` : ''}`, { token });
}

export function updateNote(token, noteId, payload) {
  return apiFetch(`/api/notes/${noteId}`, {
    method: 'PUT',
    token,
    body: payload,
  });
}

export function deleteNote(token, noteId) {
  return apiFetch(`/api/notes/${noteId}`, {
    method: 'DELETE',
    token,
  });
}
