// Address of the relay in /server/creator-studio (no trailing slash). Empty = posting is not available yet.
const API_BASE = 'https://dreamstar-creator-studio.snsforge.workers.dev';

async function studioApi(method, path, { json, body, headers } = {}) {
  if (!API_BASE) throw new Error('Posting is not available yet. Please check back soon.');
  const session = sessionStorage.getItem('studio_session');
  let res;
  try {
    res = await fetch(API_BASE + path, { method, headers: {
      ...(session ? { Authorization: 'Bearer ' + session } : {}),
      ...(json ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: json ? JSON.stringify(json) : body });
  } catch (_) { throw new Error('Could not reach the server. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error((data.error && data.error.message) || 'Request failed (' + res.status + ').');
    err.code = data.error && data.error.code;
    if (res.status === 401) sessionStorage.removeItem('studio_session');
    throw err;
  }
  return data;
}
