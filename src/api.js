/* The app's JSON API, apart from sign-in, uploads and the AI. The server uses it, and so does the
   demo on GitHub Pages, which runs this same code in the browser with a pretend disk. */
import { InputError } from './store.js';
import { search } from './notes.js';

const R = (s) => new RegExp(`^${s.replace(/:id/g, '([a-f0-9]{12})').replace(/:n/g, '(\\d{1,3})')}$`);

export function appState(store, extra = {}) {
  const s = store.settings;
  const ai = extra.aiKey ?? s.ai.key, stt = extra.sttKey ?? s.stt.key;
  return {
    meetings: store.meetings.map(({ audio, ...m }) => ({ ...m, hasAudio: Boolean(audio) && m.status === 'ready' })),
    settings: {
      yourName: s.yourName, keepAudio: s.keepAudio,
      stt: { provider: extra.sttProvider ?? s.stt.provider, model: s.stt.model, language: s.stt.language, hasKey: Boolean(stt), keyFromServer: Boolean(extra.sttKeyFromServer) },
      ai: { provider: extra.aiProvider ?? s.ai.provider, model: s.ai.model, hasKey: Boolean(ai), keyFromServer: Boolean(extra.aiKeyFromServer) },
    },
    setup: { passwordSet: Boolean(extra.passwordSet), demo: Boolean(extra.demo) },
  };
}

/** Runs one API call. Returns { status, data }, or null if no route matches. */
export function handle(store, method, route, body, query) {
  let m;
  const is = (verb, pattern) => method === verb && (m = route.match(R(pattern)));
  const ok = (status = 200, data = {}) => ({ status, data });
  const b = body ?? {};
  if (is('PUT', '/api/settings')) { store.setSettings(b); return ok(); }
  if (is('GET', '/api/search')) return ok(200, { results: search(store.meetings, query?.get?.('q') ?? '') });
  if (is('PUT', '/api/meetings/:id')) { store.update(m[1], b); return ok(); }
  if (is('DELETE', '/api/meetings/:id')) { store.remove(m[1]); return ok(); }
  if (is('POST', '/api/meetings/:id/speakers')) { store.renameSpeaker(m[1], b.from, b.to); return ok(); }
  if (is('PUT', '/api/meetings/:id/actions/:n')) { store.setAction(m[1], m[2], b); return ok(); }
  return null;
}

export { InputError };
