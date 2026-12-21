// Asks Claude or OpenAI, with your own key, for a meeting's summary, decisions and action items.
import { SCHEMA, notesPrompt, transcriptText } from './notes.js';

export class AiError extends Error {}

export async function call(doFetch, url, opts, what) {
  let res;
  try { res = await doFetch(url, opts); } catch (e) { throw new AiError(`Inkhorn couldn't reach ${what}: ${e.message}`); }
  if (!res.ok) {
    let msg = '';
    try { const d = await res.json(); msg = d?.error?.message ?? d?.err_msg ?? d?.message ?? ''; } catch { /* not JSON */ }
    throw new AiError(msg ? `${what}: ${msg}` : `${what} answered ${res.status}.`);
  }
  return res;
}

/** Notes for a transcript (an array of { t, speaker, text }). */
export async function writeNotes({ provider, key, model, fetch: doFetch = fetch, apiBase }, lines, { yourName } = {}) {
  if (!key) throw new AiError('Add an AI key in Settings to write notes. Inkhorn uses your own Claude or OpenAI key. The transcript is saved.');
  const system = notesPrompt({ yourName });
  const text = `The transcript:\n\n${transcriptText(lines)}`;
  try {
    if (provider === 'openai') {
      const res = await call(doFetch, `${apiBase ?? 'https://api.openai.com'}/v1/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model: model || 'gpt-4.1', messages: [{ role: 'system', content: system }, { role: 'user', content: text }], response_format: { type: 'json_schema', json_schema: { name: 'notes', strict: true, schema: SCHEMA } } }) }, 'OpenAI');
      const d = await res.json();
      const msg = d.choices?.[0]?.message;
      if (msg?.refusal) throw new AiError('The AI couldn\'t write notes for this meeting. The transcript is saved.');
      return JSON.parse(msg?.content ?? '{}');
    }
    const m = model || 'claude-opus-5-5';
    const body = { model: m, max_tokens: 16000, system, messages: [{ role: 'user', content: text }], output_config: { format: { type: 'json_schema', schema: SCHEMA } } };
    const headers = { 'x-api-key': key, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' };
    if (/^claude-(fable-5-[12]|opus-5-5|opus-5$|sonnet-5-5)/.test(m)) { body.fallbacks = 'default'; headers['anthropic-beta'] = 'server-side-fallback-2026-07-01'; }
    const res = await call(doFetch, `${apiBase ?? 'https://api.anthropic.com'}/v1/messages`, { method: 'POST', headers, body: JSON.stringify(body) }, 'Claude');
    const d = await res.json();
    if (d.stop_reason === 'refusal') throw new AiError('The AI couldn\'t write notes for this meeting. The transcript is saved.');
    if (d.stop_reason === 'max_tokens') throw new AiError('The notes were cut short. Try again.');
    const block = (d.content ?? []).find((b) => b.type === 'text');
    if (!block) throw new AiError('The AI gave no notes. Try again.');
    return JSON.parse(block.text);
  } catch (e) {
    if (e instanceof AiError) throw e;
    if (e instanceof SyntaxError) throw new AiError('The notes couldn\'t be read. Try again.');
    throw e;
  }
}
