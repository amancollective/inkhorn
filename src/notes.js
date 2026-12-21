// Transcripts and notes: reading the transcript files that Zoom, Teams and Meet give you (or plain
// text), what the AI is asked for, search across meetings, and copying notes out.

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const line = (v, max) => clean(v, max).replace(/\s+/g, ' ');

/** "0:42", "12:05" or "1:02:03" for a number of seconds. */
export function clock(sec) {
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
export function tidyLines(lines) {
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
export function parseTranscript(raw) {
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
export function transcriptText(lines, max = 600000) {
  const out = lines.map((l) => `${l.t !== null ? `[${clock(l.t)}] ` : ''}${l.speaker ? l.speaker + ': ' : ''}${l.text}`).join('\n');
  return out.length > max ? out.slice(0, max) + '\n[The rest of the transcript was cut because it was too long.]' : out;
}

export const SCHEMA = {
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

export function notesPrompt({ yourName = '' } = {}) {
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
export function readNotes(raw = {}) {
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
export function search(meetings, query) {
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
export function notesMarkdown(m, { transcript = false } = {}) {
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
export function notesText(m) {
  const n = m.notes ?? { summary: '', decisions: [], actions: [], questions: [] };
  const out = [`Notes: ${m.title} (${m.date})`, ''];
  if (n.summary) out.push(n.summary, '');
  if (n.decisions.length) out.push('Decisions', ...n.decisions.map((d) => `• ${d}`), '');
  if (n.actions.length) out.push('Action items', ...n.actions.map((a) => `• ${a.task}${a.owner ? ` (${a.owner}${a.due ? `, ${a.due}` : ''})` : a.due ? ` (${a.due})` : ''}`), '');
  if (n.questions.length) out.push('Open questions', ...n.questions.map((q) => `• ${q}`), '');
  return out.join('\n').trim() + '\n';
}
