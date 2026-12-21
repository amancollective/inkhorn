// Turns a recording into a transcript with your own key: OpenAI (no speaker names) or Deepgram
// (speakers told apart as "Speaker 1", "Speaker 2", which you can rename).
import fs from 'node:fs';
import path from 'node:path';
import { AiError, call } from './ai.js';
import { AUDIO_TYPES } from './store.js';

export const OPENAI_MAX = 25 * 1048576;

/** Returns { lines: [{ t, speaker, text }], duration }. */
export async function transcribe({ provider, key, model, language, fetch: doFetch = fetch, apiBase }, file) {
  if (!key) throw new AiError('Add a speech-to-text key in Settings. Inkhorn uses your own OpenAI or Deepgram key. Or paste the call\'s own transcript instead.');
  const type = AUDIO_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const size = fs.statSync(file).size;
  if (provider === 'deepgram') {
    const q = new URLSearchParams({ model: model || 'nova-3', smart_format: 'true', punctuate: 'true', diarize: 'true', utterances: 'true' });
    if (language) q.set('language', language); else q.set('detect_language', 'true');
    const res = await call(doFetch, `${apiBase ?? 'https://api.deepgram.com'}/v1/listen?${q}`, { method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': type }, body: fs.readFileSync(file) }, 'Deepgram');
    const d = await res.json();
    const utt = d.results?.utterances ?? [];
    const lines = utt.length
      ? utt.map((u) => ({ t: u.start, speaker: Number.isInteger(u.speaker) ? `Speaker ${u.speaker + 1}` : '', text: u.transcript }))
      : [{ t: 0, speaker: '', text: d.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '' }];
    return { lines, duration: d.metadata?.duration ? Math.round(d.metadata.duration) : null };
  }
  if (size > OPENAI_MAX) throw new AiError('OpenAI takes recordings up to 25 MB, which is about an hour and a half recorded in Inkhorn. For a longer one, choose Deepgram in Settings, or paste the call\'s own transcript.');
  const form = new FormData();
  const m = model || 'whisper-1';
  form.append('file', new Blob([fs.readFileSync(file)], { type }), `meeting${path.extname(file)}`);
  form.append('model', m);
  if (language) form.append('language', language.slice(0, 2));
  // whisper-1 gives times for each stretch of speech; the newer models give the text only.
  if (m === 'whisper-1') form.append('response_format', 'verbose_json');
  const res = await call(doFetch, `${apiBase ?? 'https://api.openai.com'}/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: form }, 'OpenAI');
  const d = await res.json();
  const lines = Array.isArray(d.segments) && d.segments.length ? d.segments.map((s) => ({ t: s.start, speaker: '', text: s.text })) : String(d.text ?? '').split(/(?<=[.!?])\s+(?=[A-Z])/).map((text) => ({ t: null, speaker: '', text }));
  return { lines, duration: d.duration ? Math.round(d.duration) : null };
}
