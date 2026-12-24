// Centralized API helpers so every component sends the right auth header.
// - userFetch:  attaches Authorization: Bearer <user sessionToken>
// - shopFetch:  attaches Authorization: Bearer <shop sessionToken>
// - adminFetch: attaches X-Admin-Token from localStorage (set by AdminLogin)

const BASE_URL = (import.meta.env.VITE_API_BASE || "https://darkslategrey-snail-415133.hostingersite.com");
const ADMIN_TOKEN_KEY = 'packitout_admin_token';

export { BASE_URL, ADMIN_TOKEN_KEY };

const mergeHeaders = (extra, init) => {
  const headers = new Headers(init?.headers || {});
  for (const [k, v] of Object.entries(extra)) headers.set(k, v);
  if (init?.body && !headers.has('Content-Type') && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  return headers;
};

export const exchangeIdTokenForSession = async (idToken) => {
  const res = await fetch(`${BASE_URL}/auth/oauth-login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ idToken }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Login failed.");
  return data;
};

export const userFetch = (user, path, init = {}) => {
  let token = user?.sessionToken;
  if (!token) {
    try {
      const u = localStorage.getItem("packitout_user");
      if (u) token = JSON.parse(u)?.sessionToken;
    } catch {}
  }
  const headers = mergeHeaders(
    token ? { Authorization: `Bearer ${token}` } : {},
    init
  );
  return fetch(path.startsWith('http') ? path : `${BASE_URL}${path}`, { ...init, headers });
};

export const shopFetch = (shop, path, init = {}) => {
  let token = shop?.sessionToken;
  if (!token) {
    try {
      const s = localStorage.getItem("packitout_shop");
      if (s) token = JSON.parse(s)?.sessionToken;
    } catch {}
  }
  const headers = mergeHeaders(
    token ? { Authorization: `Bearer ${token}` } : {},
    init
  );
  return fetch(path.startsWith('http') ? path : `${BASE_URL}${path}`, { ...init, headers });
};

export const getAdminToken = () => {
  try { return localStorage.getItem(ADMIN_TOKEN_KEY) || ''; } catch { return ''; }
};

export const setAdminToken = (token) => {
  try { localStorage.setItem(ADMIN_TOKEN_KEY, token); } catch {}
};

export const clearAdminToken = () => {
  try { localStorage.removeItem(ADMIN_TOKEN_KEY); } catch {}
};

export const adminFetch = (path, init = {}) => {
  const token = getAdminToken();
  const headers = mergeHeaders(
    token ? { 'X-Admin-Token': token } : {},
    init
  );
  return fetch(path.startsWith('http') ? path : `${BASE_URL}${path}`, { ...init, headers });
};

export const riderFetch = (riderSession, path, init = {}) => {
  let token = typeof riderSession === 'string' ? riderSession : riderSession?.token;
  if (!token) {
    try {
      const saved = localStorage.getItem("packitout_rider");
      if (saved) token = JSON.parse(saved)?.token;
    } catch {}
  }
  const headers = mergeHeaders(
    token ? { Authorization: `Bearer ${token}` } : {},
    init
  );
  return fetch(path.startsWith('http') ? path : `${BASE_URL}${path}`, { ...init, headers });
};
