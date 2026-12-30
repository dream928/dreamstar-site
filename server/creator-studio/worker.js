// DreamStar Creator Studio relay (Cloudflare Worker).
// Keeps the TikTok client secret off the static site. Nothing is stored here: the user's tokens go
// back to their own browser tab, encrypted with a key only this Worker can derive.
// Vars: CLIENT_KEY, REDIRECT_URI, ALLOWED_ORIGIN.  Secret: CLIENT_SECRET.

const CHUNK = 10 * 1024 * 1024;            // TikTok allows 5-64 MB; the last chunk takes the remainder (< 20 MB)
const MAX_SIZE = 4 * 1024 * 1024 * 1024;
const PRIVACY = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];

class ApiError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

const b64 = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function sealKey(env, purpose) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(env.CLIENT_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('dreamstar-creator-studio'), info: enc.encode(purpose) },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(env, purpose, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealKey(env, purpose), new TextEncoder().encode(JSON.stringify(value))));
  const out = new Uint8Array(12 + data.length); out.set(iv); out.set(data, 12);
  return b64(out);
}
async function open(env, purpose, sealed) {
  let value;
  try {
    const raw = unb64(sealed || '');
    value = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12) }, await sealKey(env, purpose), raw.slice(12))));
  } catch { throw new ApiError(401, 'session_invalid', 'Please connect your TikTok account again.'); }
  if (value.exp < Date.now()) throw new ApiError(401, 'session_expired', 'Your TikTok connection has expired. Please connect again.');
  return value;
}

const api = (env) => env.TT_API || 'https://open.tiktokapis.com';

async function form(env, path, fields) {
  const res = await fetch(api(env) + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: env.CLIENT_KEY, client_secret: env.CLIENT_SECRET, ...fields }) });
  return res.json().catch(() => ({}));
}
async function call(env, session, path, body) {
  const res = await fetch(api(env) + path, { method: 'POST',
    headers: { Authorization: 'Bearer ' + session.token, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body || {}) });
  const json = await res.json().catch(() => ({}));
  const code = json.error && json.error.code;
  if (code !== 'ok') throw new ApiError(res.status >= 400 && res.status < 500 ? res.status : 502, code || 'tiktok_unavailable', (json.error && json.error.message) || 'TikTok did not respond. Please try again.');
  return json.data || {};
}

const routes = {
  'GET /config': async (req, env) => ({ client_key: env.CLIENT_KEY, redirect_uri: env.REDIRECT_URI }),

  'POST /token': async (req, env) => {
    const { code } = await req.json();
    if (!code || typeof code !== 'string') throw new ApiError(400, 'invalid_param', 'Missing authorization code.');
    const tok = await form(env, '/v2/oauth/token/', { code, grant_type: 'authorization_code', redirect_uri: env.REDIRECT_URI });
    if (!tok.access_token) throw new ApiError(400, tok.error || 'token_failed', tok.error_description || 'TikTok sign-in failed.');
    if (!(tok.scope || '').split(',').includes('video.publish')) throw new ApiError(403, 'scope_not_authorized', 'Permission to post videos was not granted.');
    const exp = Date.now() + Math.max(60, (tok.expires_in || 86400) - 300) * 1000;
    return { session: await seal(env, 'session', { token: tok.access_token, exp }) };
  },

  'POST /creator': async (req, env, session) => call(env, await session(), '/v2/post/publish/creator_info/query/'),

  'POST /init': async (req, env, session) => {
    const s = await session();
    const b = await req.json();
    const size = b.video_size;
    if (!Number.isInteger(size) || size <= 0 || size > MAX_SIZE) throw new ApiError(400, 'invalid_param', 'Unsupported video size.');
    const draft = b.mode === 'draft';      // video.upload: goes to the creator's TikTok inbox to finish there
    if (!draft && !PRIVACY.includes(b.privacy_level)) throw new ApiError(400, 'invalid_param', 'Choose who can view this video.');
    if (!draft && b.brand_content && b.privacy_level === 'SELF_ONLY') throw new ApiError(400, 'invalid_param', 'Branded content cannot be private.');
    const chunk = size < CHUNK * 2 ? size : CHUNK;
    const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunk, total_chunk_count: Math.floor(size / chunk) };
    const data = draft ? await call(env, s, '/v2/post/publish/inbox/video/init/', { source_info }) : await call(env, s, '/v2/post/publish/video/init/', {
      post_info: { title: String(b.title || '').slice(0, 2200), privacy_level: b.privacy_level,
        disable_comment: !b.allow_comment, disable_duet: !b.allow_duet, disable_stitch: !b.allow_stitch,
        brand_content_toggle: !!b.brand_content, brand_organic_toggle: !!b.brand_organic },
      source_info,
    });
    const host = new URL(data.upload_url).hostname;
    if (!host.endsWith('.tiktokapis.com') && !env.TT_API) throw new ApiError(502, 'unexpected_upload_url', 'Unexpected upload address.');
    return { publish_id: data.publish_id, chunk_size: chunk, chunks: Math.floor(size / chunk),
      upload: await seal(env, 'upload', { url: data.upload_url, size, exp: Date.now() + 3600e3 }) };
  },

  // The browser sends one chunk at a time; X-Range is "first-last".
  'PUT /upload': async (req, env) => {
    const up = await open(env, 'upload', req.headers.get('X-Upload'));
    const m = /^(\d+)-(\d+)$/.exec(req.headers.get('X-Range') || '');
    const body = await req.arrayBuffer();
    if (!m || +m[2] >= up.size || body.byteLength !== +m[2] - +m[1] + 1) throw new ApiError(400, 'invalid_range', 'The video chunk was incomplete.');
    const type = ['video/mp4', 'video/webm', 'video/quicktime'].includes(req.headers.get('Content-Type')) ? req.headers.get('Content-Type') : 'video/mp4';
    const res = await fetch(up.url, { method: 'PUT', body, headers: { 'Content-Type': type, 'Content-Range': `bytes ${m[1]}-${m[2]}/${up.size}` } });
    if (res.status !== 201 && res.status !== 206) throw new ApiError(502, 'upload_failed', `TikTok rejected the upload (${res.status}).`);
    return { done: res.status === 201 };
  },

  'POST /status': async (req, env, session) => {
    const { publish_id } = await req.json();
    const d = await call(env, await session(), '/v2/post/publish/status/fetch/', { publish_id: String(publish_id || '') });
    return { status: d.status, fail_reason: d.fail_reason || '' };
  },

  'POST /disconnect': async (req, env, session) => {
    const s = await session();
    await form(env, '/v2/oauth/revoke/', { token: s.token });
    return { ok: true };
  },
};

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const headers = { 'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN, Vary: 'Origin', 'Cache-Control': 'no-store' };
    if (origin !== env.ALLOWED_ORIGIN) return Response.json({ error: { code: 'forbidden_origin' } }, { status: 403, headers });
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers,
      'Access-Control-Allow-Methods': 'GET, POST, PUT', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Upload, X-Range', 'Access-Control-Max-Age': '86400' } });
    const route = routes[`${req.method} ${new URL(req.url).pathname}`];
    if (!route) return Response.json({ error: { code: 'not_found' } }, { status: 404, headers });
    try {
      const session = () => open(env, 'session', (req.headers.get('Authorization') || '').replace(/^Bearer /, ''));
      return Response.json(await route(req, env, session), { headers });
    } catch (e) {
      const known = e instanceof ApiError;
      return Response.json({ error: { code: known ? e.code : 'server_error', message: known ? e.message : 'Something went wrong. Please try again.' } }, { status: known ? e.status : 500, headers });
    }
  },
};
