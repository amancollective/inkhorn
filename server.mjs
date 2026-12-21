// Runs Inkhorn.
//   /app/          the app: record, upload or paste a meeting, and get notes and action items
// Settings:
//   PORT, HOST              where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   INKHORN_PASSWORD        your password (needed when not on your own computer)
//   INKHORN_AI_KEY          your Claude or OpenAI API key for notes (or enter it in Settings)
//   INKHORN_AI_PROVIDER     anthropic (default) or openai
//   INKHORN_AI_MODEL        a model name for notes, if you want a different one from the default
//   INKHORN_STT_KEY         your OpenAI or Deepgram key for turning recordings into text
//   INKHORN_STT_PROVIDER    openai (default) or deepgram
//   INKHORN_DATA_DIR        where everything is kept (default ./data)
//   INKHORN_TRUST_PROXY     set to 1 behind a proxy such as Render's
//   INKHORN_SECRET          signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, InputError, AUDIO_TYPES } from './src/store.js';
import { writeNotes, AiError } from './src/ai.js';
import { transcribe } from './src/stt.js';
import { parseTranscript, notesMarkdown } from './src/notes.js';
import { appState, handle } from './src/api.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const CSP = "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'shared', 'fonts', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: doFetch = fetch } = {}) {
  const dir = dataDir ?? env.INKHORN_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const password = env.INKHORN_PASSWORD || '';
  const trustProxy = env.INKHORN_TRUST_PROXY === '1';
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const base = env.INKHORN_AI_BASE || undefined;
  const ai = () => { const s = store.settings.ai; return { provider: env.INKHORN_AI_PROVIDER || s.provider, model: env.INKHORN_AI_MODEL || s.model, key: env.INKHORN_AI_KEY || s.key, fetch: doFetch, apiBase: base }; };
  const stt = () => { const s = store.settings.stt; return { provider: env.INKHORN_STT_PROVIDER || s.provider, model: s.model, language: s.language, key: env.INKHORN_STT_KEY || s.key, fetch: doFetch, apiBase: base }; };

  // Each meeting is worked on in the background, one at a time: recording to text, then text to notes.
  let queue = Promise.resolve();
  async function work(id) {
    try {
      let m = store.get(id);
      if (m.status === 'transcribing') {
        const r = await transcribe(stt(), store.audioPath(m));
        m = store.setTranscript(id, r.lines, r.duration);
      }
      if (m.status === 'writing') store.setNotes(id, await writeNotes(ai(), m.transcript, { yourName: store.settings.yourName }));
    } catch (e) {
      if (!(e instanceof AiError) && !(e instanceof InputError)) log(e);
      store.fail(id, e instanceof AiError || e instanceof InputError ? e.message : 'Something went wrong. Try again.');
    }
  }
  const enqueue = (id) => { queue = queue.then(() => work(id)); return queue; };
  async function saveUpload(req, file, max) {
    let total = 0;
    const out = fs.createWriteStream(file);
    try {
      for await (const c of req) {
        total += c.length;
        if (total > max) throw new InputError('That recording is too big. Inkhorn takes files up to 300 MB.');
        if (!out.write(c)) await new Promise((r) => out.once('drain', r));
      }
      await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
      if (total < 1000) throw new InputError('That recording is empty.');
    } catch (e) { out.destroy(); fs.rmSync(file, { force: true }); throw e; }
  }

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const s = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (s?.who === 'owner' && password && s.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readBody(req, max = 200000) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > max) throw new InputError('That\'s too big.'); chunks.push(c); }
    return Buffer.concat(chunks);
  }
  async function readJson(req) {
    const b = await readBody(req, 5e6);
    try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }
  const state = () => appState(store, { aiKey: env.INKHORN_AI_KEY || undefined, aiKeyFromServer: Boolean(env.INKHORN_AI_KEY), aiProvider: env.INKHORN_AI_PROVIDER || undefined, sttKey: env.INKHORN_STT_KEY || undefined, sttKeyFromServer: Boolean(env.INKHORN_STT_KEY), sttProvider: env.INKHORN_STT_PROVIDER || undefined, passwordSet: Boolean(password) });
  const guard = async (fn) => { try { return await fn(); } catch (e) { if (e instanceof AiError) throw new InputError(e.message); throw e; } };

  async function routes(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-inkhorn'] !== '1') return send(res, 403, { error: 'Sign in from the app.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set INKHORN_PASSWORD to sign in from another device.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 60 }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-inkhorn'] !== '1') return send(res, 403, { error: 'Changes must come from the app.' });

    if (route === '/api/state' && method === 'GET') return send(res, 200, state());
    if (route === '/api/meetings/audio' && method === 'POST') {
      const ext = path.extname(String(req.headers['x-filename'] ?? '')).toLowerCase();
      if (!AUDIO_TYPES[ext]) throw new InputError('Inkhorn reads recordings in MP3, M4A, MP4, WAV, WebM or OGG.');
      const tmp = path.join(store.audioDir, `upload-${crypto.randomBytes(6).toString('hex')}${ext}`);
      await saveUpload(req, tmp, 300 * 1048576);
      const m = store.create({ title: url.searchParams.get('title'), date: url.searchParams.get('date'), source: url.searchParams.get('source') === 'recorded' ? 'recorded' : 'uploaded', audioExt: ext });
      fs.renameSync(tmp, store.audioPath(m));
      enqueue(m.id);
      return send(res, 201, { ...state(), id: m.id });
    }
    if (route === '/api/meetings/paste' && method === 'POST') {
      const b = await readJson(req);
      const m = store.create({ title: b.title, date: b.date, source: 'pasted', transcript: parseTranscript(b.text) });
      enqueue(m.id);
      return send(res, 201, { ...state(), id: m.id });
    }
    if ((m = route.match(/^\/api\/meetings\/([a-f0-9]{12})\/again$/)) && method === 'POST') {
      store.retry(m[1]);
      enqueue(m[1]);
      return send(res, 200, state());
    }
    if ((m = route.match(/^\/api\/meetings\/([a-f0-9]{12})\/notes\.md$/)) && method === 'GET') {
      const mt = store.get(m[1]);
      const name = mt.title.replace(/[^\w -]+/g, '').trim().replace(/\s+/g, '-').toLowerCase().slice(0, 60) || 'meeting';
      res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${mt.date}-${name}.md"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return res.end(notesMarkdown(mt, { transcript: url.searchParams.get('transcript') === '1' }));
    }
    if ((m = route.match(/^\/api\/meetings\/([a-f0-9]{12})\/audio$/)) && method === 'GET') {
      const mt = store.get(m[1]);
      const file = mt.status === 'ready' ? store.audioPath(mt) : null;
      if (!file || !fs.existsSync(file)) return send(res, 404, { error: 'The recording for that meeting wasn\'t kept.' });
      res.writeHead(200, { 'Content-Type': AUDIO_TYPES[path.extname(file)], 'Content-Length': fs.statSync(file).size, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      return fs.createReadStream(file).pipe(res);
    }
    const r = handle(store, method, route, method === 'GET' || method === 'DELETE' ? {} : await readJson(req), url.searchParams);
    if (r) return send(res, r.status, { ...state(), ...r.data });
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await routes(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') return redirect(res, '/app/');
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'microphone=(self), display-capture=(self), camera=()' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  store.interrupted();
  Object.assign(server, { store, password, idle: () => queue });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Inkhorn is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No INKHORN_PASSWORD set, so it only works from this computer.');
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
