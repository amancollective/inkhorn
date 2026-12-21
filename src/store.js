// Meetings, recordings and settings, kept in the data folder: inkhorn.json for meetings and their
// notes, audio/ for recordings while they're being turned into text (and after, if you keep them),
// and config.json for settings and your keys.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readNotes, tidyLines } from './notes.js';

export class InputError extends Error {}
const newId = () => crypto.randomBytes(6).toString('hex');
const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const AUDIO_TYPES = { '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.wav': 'audio/wav', '.mpeg': 'audio/mpeg', '.mpga': 'audio/mpeg' };

function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}

export const DEFAULT_SETTINGS = { yourName: '', keepAudio: false, stt: { provider: 'openai', key: '', model: '', language: '' }, ai: { provider: 'anthropic', key: '', model: '' } };
const isDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d)) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

export class Store {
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
