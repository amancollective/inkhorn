// Made from src/ by scripts/build-engine.mjs. Don't edit this copy; run "npm run build".
(function () {
'use strict';
var disk = new Map();
var nodeFs = {
  mkdirSync: function () {},
  writeFileSync: function (f, data) { disk.set(f, data); },
  renameSync: function (a, b) { disk.set(b, disk.get(a)); disk.delete(a); },
  readFileSync: function (f) { if (!disk.has(f)) { var e = new Error('missing'); e.code = 'ENOENT'; throw e; } return disk.get(f); },
  rmSync: function (f) { disk.delete(f); },
};
var nodePath = {
  join: function () { return Array.prototype.slice.call(arguments).join('/'); },
  basename: function (p) { return String(p).split(/[\\/]/).pop(); },
  extname: function (p) { var b = nodePath.basename(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; },
};
var nodeCrypto = {
  randomBytes: function (n) {
    var a = crypto.getRandomValues(new Uint8Array(n));
    return { toString: function (enc) {
      if (enc === 'hex') return Array.from(a, function (x) { return x.toString(16).padStart(2, '0'); }).join('');
      return btoa(String.fromCharCode.apply(null, a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } };
  },
};
var process = { pid: 1 };
var mods = {};
mods.notes = (function () {
// Transcripts and notes: reading the transcript files that Zoom, Teams and Meet give you (or plain
// text), what the AI is asked for, search across meetings, and copying notes out.

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const line = (v, max) => clean(v, max).replace(/\s+/g, ' ');

/** "0:42", "12:05" or "1:02:03" for a number of seconds. */
function clock(sec) {
  if (sec === null || sec === undefined || !Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.floor(sec)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}
function seconds(stamp) {
  const p = String(stamp).replace(',', '.').split(':').map(Number);
  if (p.some((n) => !Number.isFinite(n))) return null;
  return p.reduce((a, n) => a * 60 + n, 0);
}

/** Joins lines in a row from the same speaker, so a transcript reads like a conversation. */
function tidyLines(lines) {
  const out = [];
  for (const l of lines) {
    const text = line(l.text, 4000);
    if (!text) continue;
    const speaker = line(l.speaker, 60);
    const last = out[out.length - 1];
    if (last && last.speaker === speaker && (last.text.length + text.length) < 1200) last.text += ' ' + text;
    else out.push({ t: Number.isFinite(l.t) ? Math.round(l.t) : null, speaker, text });
  }
  return out.slice(0, 20000);
}

const NAMED = /^(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s+)?([^:\n]{1,40}?):\s+(.+)$/;

/**
 * Reads a transcript: WebVTT (Zoom and Teams), SRT, or plain text with lines like "Priya: Let's lock it."
 * or "[0:42] Priya: ...". Lines with no speaker are kept with an empty speaker.
 */
function parseTranscript(raw) {
  const text = String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cue = /(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;
  if (cue.test(text)) {
    const lines = [];
    for (const block of text.split(/\n\s*\n/)) {
      const rows = block.split('\n').map((r) => r.trim()).filter(Boolean);
      const at = rows.findIndex((r) => cue.test(r));
      if (at < 0) continue;
      const t = seconds(rows[at].split('-->')[0].trim());
      for (const r of rows.slice(at + 1)) {
        let speaker = '', said = r;
        const v = r.match(/^<v(?:\.[^ >]*)?\s+([^>]+)>(.*?)(?:<\/v>)?$/);
        if (v) { speaker = v[1]; said = v[2]; }
        else { const n = r.match(/^([^:]{1,40}):\s+(.+)$/); if (n && !/^\d+$/.test(n[1])) { speaker = n[1]; said = n[2]; } }
        lines.push({ t, speaker, text: said.replace(/<[^>]+>/g, '') });
      }
    }
    return tidyLines(lines);
  }
  const lines = [];
  let pending = null;
  for (const r of text.split('\n').map((x) => x.trim())) {
    if (!r) { pending = null; continue; }
    const n = r.match(NAMED);
    if (n) { lines.push({ t: n[1] ? seconds(n[1]) : null, speaker: n[2], text: n[3] }); pending = null; continue; }
    // "Priya Shah  0:42" or a name alone on its line, then what they said on the next lines (Google Meet's layout).
    const head = r.match(/^([A-Z][^\d:]{0,38}?)\s*(\d{1,2}:\d{2}(?::\d{2})?)?$/u);
    if (head && r.split(' ').length <= 4 && !/[.!?,]$/.test(r)) { pending = { speaker: head[1].trim(), t: head[2] ? seconds(head[2]) : null }; continue; }
    lines.push({ t: pending ? pending.t : null, speaker: pending ? pending.speaker : '', text: r });
  }
  return tidyLines(lines);
}

/** The transcript as text for the AI, with times and speakers. */
function transcriptText(lines, max = 600000) {
  const out = lines.map((l) => `${l.t !== null ? `[${clock(l.t)}] ` : ''}${l.speaker ? l.speaker + ': ' : ''}${l.text}`).join('\n');
  return out.length > max ? out.slice(0, max) + '\n[The rest of the transcript was cut because it was too long.]' : out;
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['title', 'summary', 'decisions', 'actions', 'questions'],
  properties: {
    title: { type: 'string', description: 'A short name for the meeting, like "Launch review".' },
    summary: { type: 'string', description: 'Two to four plain sentences: what the meeting was about and where things landed.' },
    decisions: { type: 'array', items: { type: 'string' }, description: 'What was clearly agreed. Empty if nothing was.' },
    actions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['task', 'owner', 'due'],
        properties: { task: { type: 'string', description: 'What needs doing, starting with a verb.' }, owner: { type: 'string', description: 'Who is doing it, as named in the transcript. Empty if the transcript doesn\'t make it clear.' }, due: { type: 'string', description: 'When, as said in the meeting, like "Friday". Empty if no time was given.' } },
      },
    },
    questions: { type: 'array', items: { type: 'string' }, description: 'Questions left open at the end. Empty if none.' },
  },
};

function notesPrompt({ yourName = '' } = {}) {
  return [
    'You write meeting notes from a transcript, for the people who were there.',
    'Use only what is in the transcript. Never add facts, names, numbers or dates that are not in it.',
    'Write the summary in two to four plain sentences. List decisions only when people clearly agreed. List an action item when someone said they would do something or agreed to a request.',
    'Name an owner only when the transcript makes clear who it is. If it is unclear, leave the owner empty rather than guessing.',
    'Speakers may be labelled "Speaker 1" and so on when their names are not known. Use those labels as names.',
    yourName ? `The person who recorded the meeting is ${yourName}. When they are the speaker labelled "You", or the owner is "me" or "I", use their name.` : '',
    'Write the notes in the language the meeting was held in.',
  ].filter(Boolean).join('\n');
}

/** Notes from the AI, checked and tidied. */
function readNotes(raw = {}) {
  const list = (v, max) => (Array.isArray(v) ? v : []).map((x) => line(x, 400)).filter(Boolean).slice(0, max);
  return {
    title: line(raw.title, 100),
    summary: clean(raw.summary, 2000),
    decisions: list(raw.decisions, 30),
    actions: (Array.isArray(raw.actions) ? raw.actions : []).map((a) => ({ task: line(a?.task, 300), owner: line(a?.owner, 60), due: line(a?.due, 40), done: false })).filter((a) => a.task).slice(0, 50),
    questions: list(raw.questions, 30),
  };
}

const fold = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function snippet(text, at, len) {
  const from = Math.max(0, at - 60), to = Math.min(text.length, at + len + 80);
  return (from ? '…' : '') + text.slice(from, to).trim() + (to < text.length ? '…' : '');
}

/** Finds words across meetings: in titles, notes and transcripts. Newest meetings first, at most 60 results. */
function search(meetings, query) {
  const q = fold(query).trim();
  if (q.length < 2) return [];
  const results = [];
  const sorted = [...meetings].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  for (const m of sorted) {
    const hit = (where, text, extra = {}) => { const i = fold(text).indexOf(q); if (i >= 0) results.push({ id: m.id, title: m.title, date: m.date, where, snippet: snippet(String(text), i, q.length), ...extra }); return i >= 0; };
    const n = m.notes;
    if (n) {
      hit('summary', n.summary);
      n.decisions.forEach((d) => hit('decision', d));
      n.actions.forEach((a) => hit('action', `${a.task}${a.owner ? ` (${a.owner})` : ''}`));
    }
    let shown = 0;
    for (const l of m.transcript ?? []) { if (shown >= 3) break; if (hit('transcript', l.text, { t: l.t, speaker: l.speaker })) shown++; }
    if (results.length >= 60) break;
  }
  return results.slice(0, 60);
}

/** The notes as Markdown, for a wiki or a document. */
function notesMarkdown(m, { transcript = false } = {}) {
  const n = m.notes ?? { summary: '', decisions: [], actions: [], questions: [] };
  const out = [`# ${m.title}`, '', m.date, ''];
  if (n.summary) out.push('## Summary', '', n.summary, '');
  if (n.decisions.length) out.push('## Decisions', '', ...n.decisions.map((d) => `- ${d}`), '');
  if (n.actions.length) out.push('## Action items', '', ...n.actions.map((a) => `- [${a.done ? 'x' : ' '}] ${a.task}${a.owner ? ` (${a.owner}${a.due ? `, ${a.due}` : ''})` : a.due ? ` (${a.due})` : ''}`), '');
  if (n.questions.length) out.push('## Open questions', '', ...n.questions.map((q) => `- ${q}`), '');
  if (transcript && m.transcript?.length) out.push('## Transcript', '', ...m.transcript.map((l) => `${l.t !== null ? `\`${clock(l.t)}\` ` : ''}${l.speaker ? `**${l.speaker}:** ` : ''}${l.text}`), '');
  return out.join('\n');
}

/** The notes as plain text, ready to paste into an email. */
function notesText(m) {
  const n = m.notes ?? { summary: '', decisions: [], actions: [], questions: [] };
  const out = [`Notes: ${m.title} (${m.date})`, ''];
  if (n.summary) out.push(n.summary, '');
  if (n.decisions.length) out.push('Decisions', ...n.decisions.map((d) => `• ${d}`), '');
  if (n.actions.length) out.push('Action items', ...n.actions.map((a) => `• ${a.task}${a.owner ? ` (${a.owner}${a.due ? `, ${a.due}` : ''})` : a.due ? ` (${a.due})` : ''}`), '');
  if (n.questions.length) out.push('Open questions', ...n.questions.map((q) => `• ${q}`), '');
  return out.join('\n').trim() + '\n';
}

return { clock, tidyLines, parseTranscript, transcriptText, SCHEMA, notesPrompt, readNotes, search, notesMarkdown, notesText };
})();
mods.store = (function () {
// Meetings, recordings and settings, kept in the data folder: inkhorn.json for meetings and their
// notes, audio/ for recordings while they're being turned into text (and after, if you keep them),
// and config.json for settings and your keys.
const fs = nodeFs;
const path = nodePath;
const crypto = nodeCrypto;
const { readNotes, tidyLines } = mods.notes;

class InputError extends Error {}
const newId = () => crypto.randomBytes(6).toString('hex');
const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const AUDIO_TYPES = { '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.wav': 'audio/wav', '.mpeg': 'audio/mpeg', '.mpga': 'audio/mpeg' };

function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}

const DEFAULT_SETTINGS = { yourName: '', keepAudio: false, stt: { provider: 'openai', key: '', model: '', language: '' }, ai: { provider: 'anthropic', key: '', model: '' } };
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    this.audioDir = path.join(dir, 'audio');
    fs.mkdirSync(this.audioDir, { recursive: true });
    this.file = path.join(dir, 'inkhorn.json');
    this.configFile = path.join(dir, 'config.json');
    this.meetings = readJson(this.file, {}).meetings ?? [];
    const c = readJson(this.configFile, {});
    this.settings = { ...DEFAULT_SETTINGS, ...c, stt: { ...DEFAULT_SETTINGS.stt, ...c.stt }, ai: { ...DEFAULT_SETTINGS.ai, ...c.ai } };
  }
  save() { writeJson(this.file, { meetings: this.meetings }); }
  saveConfig() { writeJson(this.configFile, this.settings, 0o600); }
  get(id) { const m = this.meetings.find((x) => x.id === id); if (!m) throw new InputError('That meeting isn\'t here any more.'); return m; }
  audioPath(m) { return m.audio ? path.join(this.audioDir, m.audio) : null; }
  dropAudio(m) { if (m.audio) fs.rmSync(path.join(this.audioDir, m.audio), { force: true }); m.audio = null; }

  /** A new meeting. source: recorded, uploaded or pasted. Returns it with status "transcribing" (audio) or "writing" (transcript). */
  create({ title, date, source, audioExt, transcript }) {
    if (!['recorded', 'uploaded', 'pasted'].includes(source)) throw new InputError('Record, upload or paste a meeting.');
    const d = isDate(date) ? date : new Date(this.now()).toISOString().slice(0, 10);
    const m = { id: newId(), title: line(title, 100) || 'Meeting', named: Boolean(line(title, 100)), date: d, source, createdAt: new Date(this.now()).toISOString(), status: 'writing', error: '', audio: null, duration: null, transcript: [], notes: null };
    if (audioExt) { m.audio = `${m.id}${audioExt}`; m.status = 'transcribing'; }
    else {
      m.transcript = tidyLines(transcript ?? []);
      if (!m.transcript.length) throw new InputError('That transcript is empty. Paste the text of the meeting.');
      m.duration = m.transcript.reduce((a, l) => (l.t !== null && l.t > a ? l.t : a), 0) || null;
    }
    this.meetings.unshift(m);
    this.save();
    return m;
  }
  setTranscript(id, lines, duration) {
    const m = this.get(id);
    m.transcript = tidyLines(lines);
    m.duration = duration ?? (m.transcript.reduce((a, l) => (l.t !== null && l.t > a ? l.t : a), 0) || null);
    m.status = 'writing';
    m.error = '';
    if (!m.transcript.length) { m.status = 'failed'; m.error = 'No speech was found in that recording.'; }
    else if (!this.settings.keepAudio) this.dropAudio(m);
    this.save();
    return m;
  }
  setNotes(id, raw) {
    const m = this.get(id);
    const n = readNotes(raw);
    const old = m.notes;
    if (old) for (const a of n.actions) if (old.actions.some((o) => o.done && o.task === a.task)) a.done = true;
    m.notes = n;
    if (!m.named && n.title) m.title = n.title;
    m.status = 'ready';
    m.error = '';
    this.save();
    return m;
  }
  fail(id, message) {
    const m = this.meetings.find((x) => x.id === id);
    if (!m) return;
    m.status = 'failed';
    m.error = line(message, 400) || 'Something went wrong.';
    this.save();
  }
  /** Ready to try again: back to transcribing if the recording is still here and there's no transcript, otherwise writing. */
  retry(id) {
    const m = this.get(id);
    if (m.status !== 'failed' && m.status !== 'ready') throw new InputError('Inkhorn is still working on that meeting.');
    if (!m.transcript.length && !(m.audio && fs.existsSync(this.audioPath(m)))) throw new InputError('The recording for that meeting isn\'t here any more. Upload it again.');
    m.status = m.transcript.length ? 'writing' : 'transcribing';
    m.error = '';
    this.save();
    return m;
  }
  /** Meetings that were being worked on when Inkhorn stopped. */
  interrupted() {
    let changed = false;
    for (const m of this.meetings) if (m.status === 'transcribing' || m.status === 'writing') { m.status = 'failed'; m.error = 'Inkhorn stopped before this was finished. Try again.'; changed = true; }
    if (changed) this.save();
  }

  update(id, b = {}) {
    const m = this.get(id);
    if (b.title !== undefined) { const t = line(b.title, 100); if (!t) throw new InputError('Give the meeting a name.'); m.title = t; m.named = true; }
    if (b.date !== undefined) { if (!isDate(b.date)) throw new InputError('Choose the date of the meeting.'); m.date = b.date; }
    this.save();
    return m;
  }
  /** Gives a speaker a name everywhere in the meeting: the transcript and the action items. */
  renameSpeaker(id, from, to) {
    const m = this.get(id);
    const a = line(from, 60), b = line(to, 60);
    if (!b) throw new InputError('Type the name to use.');
    if (!m.transcript.some((l) => l.speaker === a)) throw new InputError('That speaker isn\'t in this meeting.');
    for (const l of m.transcript) if (l.speaker === a) l.speaker = b;
    if (m.notes) for (const x of m.notes.actions) if (x.owner === a) x.owner = b;
    this.save();
    return m;
  }
  setAction(id, i, b = {}) {
    const m = this.get(id);
    const a = m.notes?.actions?.[Number(i)];
    if (!a) throw new InputError('That action item isn\'t here any more.');
    if (b.done !== undefined) a.done = Boolean(b.done);
    if (b.owner !== undefined) a.owner = line(b.owner, 60);
    if (b.task !== undefined) { const t = line(b.task, 300); if (!t) throw new InputError('Say what needs doing.'); a.task = t; }
    if (b.due !== undefined) a.due = line(b.due, 40);
    this.save();
    return m;
  }
  remove(id) {
    const m = this.get(id);
    this.dropAudio(m);
    this.meetings = this.meetings.filter((x) => x.id !== id);
    this.save();
  }

  setSettings(b = {}) {
    const s = this.settings;
    if (b.yourName !== undefined) s.yourName = line(b.yourName, 60);
    if (b.keepAudio !== undefined) s.keepAudio = Boolean(b.keepAudio);
    const key = (k) => { const v = String(k).trim(); if (v && !/^[A-Za-z0-9_\-.]{20,300}$/.test(v)) throw new InputError('That doesn\'t look like an API key.'); return v; };
    if (b.stt) {
      if (b.stt.provider !== undefined) { if (!['openai', 'deepgram'].includes(b.stt.provider)) throw new InputError('Choose OpenAI or Deepgram.'); s.stt.provider = b.stt.provider; }
      if (b.stt.model !== undefined) s.stt.model = line(b.stt.model, 80);
      if (b.stt.language !== undefined) { const l = line(b.stt.language, 10).toLowerCase(); if (l && !/^[a-z]{2,3}(-[a-z]{2})?$/.test(l)) throw new InputError('Use a language code like "en" or "es", or leave it empty.'); s.stt.language = l; }
      if (b.stt.key !== undefined) s.stt.key = key(b.stt.key);
    }
    if (b.ai) {
      if (b.ai.provider !== undefined) { if (!['anthropic', 'openai'].includes(b.ai.provider)) throw new InputError('Choose Claude or OpenAI.'); s.ai.provider = b.ai.provider; }
      if (b.ai.model !== undefined) s.ai.model = line(b.ai.model, 80);
      if (b.ai.key !== undefined) s.ai.key = key(b.ai.key);
    }
    this.saveConfig();
  }
}

return { InputError, AUDIO_TYPES, DEFAULT_SETTINGS, Store };
})();
mods.api = (function () {
/* The app's JSON API, apart from sign-in, uploads and the AI. The server uses it, and so does the
   demo on GitHub Pages, which runs this same code in the browser with a pretend disk. */
const { InputError } = mods.store;
const { search } = mods.notes;

const R = (s) => new RegExp(`^${s.replace(/:id/g, '([a-f0-9]{12})').replace(/:n/g, '(\\d{1,3})')}$`);

function appState(store, extra = {}) {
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
function handle(store, method, route, body, query) {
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



return { appState, handle };
})();
window.InkhornEngine = { Store: mods.store.Store, InputError: mods.store.InputError, handle: mods.api.handle, appState: mods.api.appState, notes: mods.notes, disk: disk };
})();
