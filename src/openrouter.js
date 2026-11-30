// The player's own OpenRouter account ("bring your own key"), in the browser, by OpenRouter's
// OAuth PKCE flow (https://openrouter.ai/docs/use-cases/oauth-pkce):
//
//   1. On the player's click, a popup opens OpenRouter's sign-in page with a SHA-256 challenge of
//      a fresh random verifier, a random `state`, a key label, a prefilled credit limit and expiry.
//   2. OpenRouter sends the popup back to the callback page (web/openrouter-callback.html, on the
//      game's own origin), which hands the code to the game (postMessage to its opener, checked
//      by origin, and a BroadcastChannel) and closes.
//   3. The game exchanges the code and its verifier for a key: POST /api/v1/auth/keys.
//
// The key is kept in memory only, never in localStorage, sessionStorage, IndexedDB or cookies,
// as OpenRouter asks: after a reload the player reconnects with one click (OpenRouter remembers
// their sign-in). If the popup is blocked, the page goes to OpenRouter and back instead (the
// verifier waits in sessionStorage until it returns; the game saves first).
//
// Then the wire is asked for directly from the browser: POST /api/v1/chat/completions with a
// strict JSON schema, the same prompts and checks as the relay (src/generate.js).

const B64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomText = (n) => B64(globalThis.crypto.getRandomValues(new Uint8Array(n)));

/** base64url(SHA-256(text)), the PKCE challenge of a verifier. */
export async function challengeOf(verifier) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return B64(new Uint8Array(d));
}

export const MESSAGE = 'opencolumns:openrouter';
const PENDING = 'opencolumns.openrouter.pending';   // sessionStorage, for the redirect fallback only
const MODEL_KEY = 'opencolumns.openrouter.model';   // localStorage: the chosen model (not a secret)
const PRICES_KEY = 'opencolumns.openrouter.models';  // localStorage: OpenRouter's public price list

/** What the errors mean to a player. */
export const PROBLEMS = {
  key: 'Your OpenRouter key no longer works: connect again.',
  credit: 'Your OpenRouter key is out of credit: today\'s wire comes from the archive.',
  rate: 'OpenRouter is busy (rate limited): today\'s wire comes from the archive.',
  fail: 'The model did not answer well: today\'s wire comes from the archive.',
  timeout: 'The model took too long: today\'s wire comes from the archive.',
};

/**
 * A client for the player's OpenRouter account. Options: base (default https://openrouter.ai),
 * label (the key's label), limit (USD, default 1), expiration (default "30-days"), callbackUrl
 * (the callback page's URL), title and referer (sent with every request), model (the default
 * model), models (the picker's model ids), win (window), timeout (ms).
 */
export function createOpenRouter(opts = {}) {
  const win = opts.win || globalThis.window;
  const base = (opts.base || 'https://openrouter.ai').replace(/\/+$/, '');
  const listeners = new Set();
  let key = null;            // in memory only
  let pending = null;        // { verifier, state, resolve, reject }
  const store = (k) => { try { return win.localStorage.getItem(k); } catch { return null; } };
  const keep = (k, v) => { try { if (v === null) win.localStorage.removeItem(k); else win.localStorage.setItem(k, v); } catch { /* fine */ } };
  let model = store(MODEL_KEY) || opts.model || 'anthropic/claude-haiku-5.5';
  const notify = () => { for (const fn of listeners) fn(api); };

  function authUrl(challenge, state, callback) {
    const u = new URL(`${base}/auth`);
    u.searchParams.set('callback_url', callback);
    u.searchParams.set('code_challenge', challenge);
    u.searchParams.set('code_challenge_method', 'S256');
    u.searchParams.set('state', state);
    if (opts.label) u.searchParams.set('key_label', opts.label);
    u.searchParams.set('limit', String(Math.round((opts.limit ?? 1) * 100) / 100));
    u.searchParams.set('expiration', opts.expiration || '30-days');
    return u.href;
  }

  async function exchange(code, verifier) {
    const res = await fetch(`${base}/api/v1/auth/keys`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' }),
    });
    if (!res.ok) throw new Error(res.status === 403 ? 'OpenRouter refused the sign-in (it may have expired): try again.' : `OpenRouter answered ${res.status}.`);
    const data = await res.json();
    if (!data || typeof data.key !== 'string') throw new Error('OpenRouter gave no key.');
    key = data.key;
    notify();
    return true;
  }

  function receive(data) {
    if (!pending || !data || data.type !== MESSAGE || data.state !== pending.state) return;
    const p = pending;
    pending = null;
    if (!data.code) { p.reject(new Error(data.error ? `OpenRouter: ${data.error}` : 'The sign-in was cancelled.')); return; }
    exchange(data.code, p.verifier).then(p.resolve, p.reject);
  }
  if (win) {
    win.addEventListener('message', (e) => { if (e.origin === win.location.origin) receive(e.data); });
    try {
      const bc = new BroadcastChannel(MESSAGE);
      bc.onmessage = (e) => receive(e.data);
      if (bc.unref) bc.unref();   // Node: do not keep the process alive for it
    } catch { /* no BroadcastChannel: the opener's message is enough */ }
  }

  const api = {
    get connected() { return !!key; },
    get model() { return model; },
    set model(m) { model = m; keep(MODEL_KEY, m); notify(); },
    get waiting() { return !!pending; },
    base,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    /**
     * Connects, on the player's click: a popup to OpenRouter and back. Resolves true when the key
     * is in hand. If the popup is blocked, `beforeRedirect()` is called (save the game) and the
     * page itself goes to OpenRouter; completeRedirect() finishes it when the page loads again.
     */
    connect({ beforeRedirect } = {}) {
      const popup = win.open('', 'opencolumns-openrouter', 'popup,width=520,height=760');
      const verifier = randomText(32);
      const state = randomText(16);
      return new Promise((resolve, reject) => {
        challengeOf(verifier).then(async (challenge) => {
          if (!popup || popup.closed) {
            win.sessionStorage.setItem(PENDING, JSON.stringify({ verifier, state }));
            if (beforeRedirect) await beforeRedirect();
            const back = new URL(win.location.href);
            back.searchParams.delete('code');
            back.searchParams.delete('state');
            win.location.assign(authUrl(challenge, state, back.href));
            return;
          }
          // A code is single-use and lasts ten minutes: stop waiting after that.
          const timer = setTimeout(() => { if (pending && pending.state === state) { pending = null; notify(); reject(new Error('The sign-in took too long: try again.')); } }, 10 * 60 * 1000);
          const done = (f) => (x) => { clearTimeout(timer); f(x); };
          pending = { verifier, state, resolve: done(resolve), reject: done(reject) };
          notify();
          popup.location.href = authUrl(challenge, state, new URL(opts.callbackUrl || 'openrouter-callback.html', win.location.href).href);
        }, reject);
      });
    },

    /** Stops waiting for a sign-in. */
    cancel() { if (pending) { const p = pending; pending = null; notify(); p.reject(new Error('cancelled')); } },

    /** After a full-page redirect: exchanges the code in the address, if it is ours. */
    async completeRedirect() {
      const u = new URL(win.location.href);
      const code = u.searchParams.get('code');
      const raw = win.sessionStorage.getItem(PENDING);
      if (!code || !raw) return false;
      win.sessionStorage.removeItem(PENDING);
      u.searchParams.delete('code');
      const state = u.searchParams.get('state');
      u.searchParams.delete('state');
      win.history.replaceState(null, '', u.href);
      const p = JSON.parse(raw);
      if (state !== p.state) throw new Error('The sign-in did not match: try again.');
      return exchange(code, p.verifier);
    },

    /** Forgets the key (to revoke it for good: https://openrouter.ai/settings/keys). */
    disconnect() { key = null; notify(); },

    /** Asks for a chat completion. Resolves { content } or { problem, status } (see PROBLEMS). */
    async chat(body, { timeout = opts.timeout || 60000 } = {}) {
      if (!key) return { problem: 'key', status: 0 };
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeout);
      try {
        const res = await fetch(`${base}/api/v1/chat/completions`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${key}`,
            'content-type': 'application/json',
            'HTTP-Referer': opts.referer || win.location.origin,
            'X-OpenRouter-Title': opts.title || 'OpenColumns',
          },
          body: JSON.stringify(body),
          signal: ctl.signal,
        });
        if (res.status === 401) { key = null; notify(); return { problem: 'key', status: 401 }; }
        if (res.status === 402) return { problem: 'credit', status: 402 };
        if (res.status === 429) return { problem: 'rate', status: 429 };
        if (!res.ok) return { problem: 'fail', status: res.status };
        const data = await res.json();
        const content = data && data.choices && data.choices[0] && data.choices[0].message ? data.choices[0].message.content : null;
        return content ? { content } : { problem: 'fail', status: res.status };
      } catch (e) {
        return { problem: e && e.name === 'AbortError' ? 'timeout' : 'fail', status: 0 };
      } finally {
        clearTimeout(timer);
      }
    },

    /** OpenRouter's public list of models and prices (no key needed), cached for a day. */
    async models() {
      try {
        const c = JSON.parse(store(PRICES_KEY) || 'null');
        if (c && Date.now() - c.at < 86_400_000 && c.base === base) return c.data;
      } catch { /* refetch */ }
      try {
        const res = await fetch(`${base}/api/v1/models`);
        if (!res.ok) return [];
        const data = ((await res.json()).data || []).map((m) => ({
          id: m.id, name: m.name, prompt: Number(m.pricing && m.pricing.prompt) || 0, completion: Number(m.pricing && m.pricing.completion) || 0,
          structured: (m.supported_parameters || []).some((p) => p === 'structured_outputs' || p === 'response_format'),
        }));
        keep(PRICES_KEY, JSON.stringify({ at: Date.now(), base, data }));
        return data;
      } catch { return []; }
    },
  };
  return api;
}

/** About what a day of play costs with a model (one wire: ~3,000 tokens in, ~7,000 out). */
export function costPerDay(m, tokens = { in: 3000, out: 7000 }) {
  return m ? m.prompt * tokens.in + m.completion * tokens.out : null;
}

/** "about 0.4¢ a day", "about 3¢ a day", "about $0.12 a day". */
export function costText(usd) {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return '';
  if (usd < 0.01) return `about ${(usd * 100).toFixed(1).replace(/\.0$/, '')}¢ a day`;
  if (usd < 0.1) return `about ${Math.round(usd * 100)}¢ a day`;
  return `about $${usd.toFixed(2)} a day`;
}
