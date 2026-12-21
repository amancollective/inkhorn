import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';

export const KEY = 'sk-ant-test-0123456789abcdef';
export const OPENAI = 'sk-openai-test-0123456789abcdef';
export const DEEPGRAM = 'dg-test-0123456789abcdef0123';
export const NOTES = { title: 'Launch review', summary: 'Launch is set for the 14th. The pricing page and the FAQ come first.', decisions: ['Launch on the 14th.'], actions: [{ task: 'Get the pricing page ready', owner: 'Dev', due: 'Friday' }, { task: 'Draft the launch FAQ', owner: 'Speaker 2', due: '' }], questions: [] };
export const VTT = 'WEBVTT\n\n1\n00:00:42.000 --> 00:00:45.000\n<v Priya>Let\'s lock the launch for the 14th.</v>\n\n2\n00:00:51.000 --> 00:00:55.000\n<v Dev>I\'ll have the pricing page ready by Friday.</v>\n';
/** Enough bytes to pass as a recording. */
export const AUDIO = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(4000, 3)]);

/** Pretend Claude, OpenAI and Deepgram services. */
export function fakeAi({ notes = () => NOTES, stop = 'end_turn' } = {}) {
  const calls = [];
  const fetch = async (url, opts) => {
    const u = new URL(url);
    const reply = (st, b) => ({ ok: st < 400, status: st, json: async () => b });
    if (u.pathname === '/v1/messages') {
      const body = JSON.parse(opts.body);
      calls.push({ path: u.pathname, headers: opts.headers, body });
      if (opts.headers['x-api-key'] !== KEY) return reply(401, { error: { message: 'invalid x-api-key' } });
      return reply(200, { stop_reason: stop, content: stop === 'refusal' ? [] : [{ type: 'text', text: JSON.stringify(notes(body)) }] });
    }
    if (u.pathname === '/v1/listen') {
      calls.push({ path: u.pathname, headers: opts.headers, query: Object.fromEntries(u.searchParams), size: opts.body.length });
      if (opts.headers.Authorization !== `Token ${DEEPGRAM}`) return reply(401, { err_msg: 'Invalid credentials.' });
      return reply(200, { metadata: { duration: 75.4 }, results: { utterances: [{ start: 0.5, speaker: 0, transcript: 'Let\'s lock the launch for the 14th.' }, { start: 4.2, speaker: 1, transcript: 'I can draft the FAQ.' }] } });
    }
    if (opts.headers.Authorization !== `Bearer ${OPENAI}`) return reply(401, { error: { message: 'Incorrect API key provided' } });
    if (u.pathname === '/v1/audio/transcriptions') {
      const form = opts.body;
      calls.push({ path: u.pathname, model: form.get('model'), format: form.get('response_format'), size: (await form.get('file').arrayBuffer()).byteLength });
      return reply(200, { duration: 61, text: 'Hello all. Let\'s start.', segments: [{ start: 0, text: 'Hello all.' }, { start: 2.4, text: 'Let\'s start.' }] });
    }
    if (u.pathname === '/v1/chat/completions') { calls.push({ path: u.pathname, body: JSON.parse(opts.body) }); return reply(200, { choices: [{ message: { content: JSON.stringify(notes()) } }] }); }
    return reply(404, { error: { message: 'Unknown' } });
  };
  return { fetch, calls };
}

export async function start({ env = {}, fetch, now, dataDir } = {}) {
  dataDir ??= fs.mkdtempSync(path.join(os.tmpdir(), 'inkhorn-'));
  const server = createServer({ env, dataDir, log: () => {}, fetch, now });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(method, url, body, headers = {}) {
    const res = await globalThis.fetch(base + url, {
      method, redirect: 'manual',
      headers: { 'X-Inkhorn': '1', ...(body !== undefined ? { 'Content-Type': Buffer.isBuffer(body) ? 'application/octet-stream' : 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  const close = (keep) => new Promise((r) => { server.close(r); server.closeAllConnections(); if (!keep) fs.rmSync(dataDir, { recursive: true, force: true }); });
  return { server, base, api, dataDir, close, idle: () => server.idle() };
}
