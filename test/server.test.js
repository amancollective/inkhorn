import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, fakeAi, KEY, OPENAI, DEEPGRAM, VTT, AUDIO, NOTES } from './helpers.js';
import { staticFile } from '../server.mjs';

test('without a password, only this computer can use it', async () => {
  const s = await start();
  try {
    assert.equal((await s.api('GET', '/api/state')).status, 200);
    assert.equal((await s.api('GET', '/api/state', undefined, { 'X-Forwarded-For': '203.0.113.9' })).status, 401);
    assert.equal((await s.api('PUT', '/api/settings', {}, { 'X-Inkhorn': '' })).status, 403);
  } finally { await s.close(); }
});

test('with a password, you sign in first', async () => {
  const s = await start({ env: { INKHORN_PASSWORD: 'a long password' } });
  try {
    assert.equal((await s.api('GET', '/api/state')).status, 401);
    assert.equal((await s.api('POST', '/api/login', { password: 'a long password' })).status, 200);
    assert.equal((await s.api('GET', '/api/state')).status, 200);
  } finally { await s.close(); }
});

test('a pasted Teams transcript becomes notes, named after the meeting, with action items', async () => {
  const ai = fakeAi();
  const s = await start({ env: { INKHORN_AI_KEY: KEY }, fetch: ai.fetch });
  try {
    const r = await s.api('POST', '/api/meetings/paste', { text: VTT, date: '2026-03-03' });
    assert.equal(r.status, 201);
    await s.idle();
    const m = (await s.api('GET', '/api/state')).data.meetings[0];
    assert.equal(m.status, 'ready');
    assert.equal(m.title, 'Launch review');
    assert.equal(m.source, 'pasted');
    assert.equal(m.notes.actions.length, 2);
    const req = ai.calls[0];
    assert.equal(req.body.model, 'claude-opus-5-5');
    assert.equal(req.body.fallbacks, 'default');
    assert.match(req.body.messages[0].content, /\[0:42\] Priya: Let's lock the launch/);
    assert.match(req.body.system, /Use only what is in the transcript/);
    // tick an action, rename a speaker, search, export
    await s.api('PUT', `/api/meetings/${m.id}/actions/0`, { done: true });
    const renamed = (await s.api('POST', `/api/meetings/${m.id}/speakers`, { from: 'Dev', to: 'Dev Kumar' })).data.meetings[0];
    assert.equal(renamed.notes.actions[0].done, true);
    assert.equal(renamed.notes.actions[0].owner, 'Dev Kumar');
    assert.equal(renamed.transcript[1].speaker, 'Dev Kumar');
    assert.deepEqual((await s.api('GET', '/api/search?q=pricing%20page')).data.results.map((x) => x.where), ['summary', 'action', 'transcript']);
    const md = (await s.api('GET', `/api/meetings/${m.id}/notes.md?transcript=1`));
    assert.match(md.headers.get('content-disposition'), /2026-03-03-launch-review\.md/);
    assert.match(md.data.toString(), /- \[x\] Get the pricing page ready \(Dev Kumar, Friday\)/);
    // write the notes again: ticks are kept
    await s.api('POST', `/api/meetings/${m.id}/again`);
    await s.idle();
    assert.equal((await s.api('GET', '/api/state')).data.meetings[0].notes.actions[0].done, true);
    assert.equal(ai.calls.length, 2);
    assert.equal((await s.api('DELETE', `/api/meetings/${m.id}`)).data.meetings.length, 0);
  } finally { await s.close(); }
});

test('a recording with Deepgram: speakers told apart, then the recording is removed', async () => {
  const ai = fakeAi();
  const s = await start({ env: { INKHORN_AI_KEY: KEY, INKHORN_STT_KEY: DEEPGRAM, INKHORN_STT_PROVIDER: 'deepgram' }, fetch: ai.fetch });
  try {
    const r = await s.api('POST', '/api/meetings/audio?source=recorded&title=Standup&date=2026-03-04', AUDIO, { 'X-Filename': 'call.webm' });
    assert.equal(r.status, 201);
    assert.equal(r.data.meetings[0].status, 'transcribing');
    await s.idle();
    const m = (await s.api('GET', '/api/state')).data.meetings[0];
    assert.equal(m.status, 'ready');
    assert.equal(m.title, 'Standup');
    assert.equal(m.duration, 75);
    assert.deepEqual(m.transcript.map((l) => l.speaker), ['Speaker 1', 'Speaker 2']);
    const dg = ai.calls.find((c) => c.path === '/v1/listen');
    assert.equal(dg.query.diarize, 'true');
    assert.equal(dg.query.detect_language, 'true');
    assert.equal(dg.headers['Content-Type'], 'audio/webm');
    assert.equal(dg.size, AUDIO.length);
    assert.deepEqual(fs.readdirSync(path.join(s.dataDir, 'audio')), []);
    assert.equal(m.hasAudio, false);
  } finally { await s.close(); }
});

test('a recording with OpenAI, kept to play back; bad files and missing keys come back as plain messages', async () => {
  const ai = fakeAi();
  const s = await start({ fetch: ai.fetch });
  try {
    assert.equal((await s.api('POST', '/api/meetings/audio', AUDIO, { 'X-Filename': 'call.exe' })).status, 400);
    assert.equal((await s.api('POST', '/api/meetings/audio', Buffer.alloc(10), { 'X-Filename': 'call.mp3' })).status, 400);
    assert.deepEqual(fs.readdirSync(path.join(s.dataDir, 'audio')), []);
    await s.api('POST', '/api/meetings/audio', AUDIO, { 'X-Filename': 'call.m4a' });
    await s.idle();
    let m = (await s.api('GET', '/api/state')).data.meetings[0];
    assert.equal(m.status, 'failed');
    assert.match(m.error, /Add a speech-to-text key in Settings/);
    await s.api('PUT', '/api/settings', { keepAudio: true, stt: { provider: 'openai', key: OPENAI }, ai: { provider: 'openai', key: OPENAI } });
    await s.api('POST', `/api/meetings/${m.id}/again`);
    await s.idle();
    m = (await s.api('GET', '/api/state')).data.meetings[0];
    assert.equal(m.status, 'ready');
    assert.equal(m.transcript[0].text, 'Hello all. Let\'s start.');
    assert.equal(m.transcript[0].t, 0);
    assert.equal(ai.calls.find((c) => c.path === '/v1/audio/transcriptions').format, 'verbose_json');
    assert.equal(ai.calls.at(-1).body.model, 'gpt-4.1');
    assert.equal(m.hasAudio, true);
    const audio = await s.api('GET', `/api/meetings/${m.id}/audio`);
    assert.equal(audio.headers.get('content-type'), 'audio/mp4');
    assert.equal(audio.data.length, AUDIO.length);
    const state = JSON.stringify((await s.api('GET', '/api/state')).data);
    assert.ok(!state.includes(OPENAI));
    assert.equal((await s.api('PUT', '/api/settings', { stt: { language: 'not a language' } })).status, 400);
    assert.equal((await s.api('POST', '/api/meetings/paste', { text: '   ' })).status, 400);
  } finally { await s.close(); }
});

test('the AI declining, and Inkhorn stopping mid-meeting, both leave something to retry', async () => {
  const s = await start({ env: { INKHORN_AI_KEY: KEY }, fetch: fakeAi({ stop: 'refusal' }).fetch });
  let dir;
  try {
    await s.api('POST', '/api/meetings/paste', { text: 'Priya: Hello\nDev: Hi' });
    await s.idle();
    const m = (await s.api('GET', '/api/state')).data.meetings[0];
    assert.equal(m.status, 'failed');
    assert.match(m.error, /couldn't write notes/);
    assert.equal(m.transcript.length, 2);
    // pretend Inkhorn stopped while writing
    s.server.store.meetings[0].status = 'writing';
    s.server.store.save();
    dir = s.dataDir;
  } finally { await s.close(true); }
  const again = await start({ dataDir: dir, env: { INKHORN_AI_KEY: KEY }, fetch: fakeAi().fetch });
  try {
    const m = (await again.api('GET', '/api/state')).data.meetings[0];
    assert.equal(m.status, 'failed');
    assert.match(m.error, /stopped before this was finished/);
    await again.api('POST', `/api/meetings/${m.id}/again`);
    await again.idle();
    assert.equal((await again.api('GET', '/api/state')).data.meetings[0].status, 'ready');
  } finally { await again.close(); }
});

test('only the app\'s own files are served, and pages get a strict policy', async () => {
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/data/config.json'), null);
  assert.ok(staticFile('/app/'));
  const s = await start();
  try {
    const r = await fetch(`${s.base}/app/`);
    assert.match(r.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(r.headers.get('permissions-policy'), /microphone=\(self\)/);
  } finally { await s.close(); }
});
