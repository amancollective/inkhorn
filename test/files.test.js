import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { browserEngine } from '../scripts/build-engine.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the browser copy of the code is up to date (run "npm run build" if this fails)', () => {
  assert.equal(fs.readFileSync(path.join(root, 'site/shared/engine.js'), 'utf8'), browserEngine());
});

test('the browser copy keeps meetings like the server', () => {
  const window = {};
  new Function('window', 'crypto', 'btoa', fs.readFileSync(path.join(root, 'site/shared/engine.js'), 'utf8'))(window, globalThis.crypto, globalThis.btoa);
  const E = window.InkhornEngine;
  const store = new E.Store('demo');
  const m = store.create({ title: 'Standup', date: '2026-03-04', source: 'pasted', transcript: E.notes.parseTranscript('Priya: Hello\nDev: I will fix the login page') });
  store.setNotes(m.id, { summary: 'Short.', decisions: [], actions: [{ task: 'Fix the login page', owner: 'Dev', due: '' }], questions: [] });
  assert.equal(E.handle(store, 'PUT', `/api/meetings/${m.id}/actions/0`, { done: true }).status, 200);
  assert.equal(E.appState(store).meetings[0].notes.actions[0].done, true);
  assert.equal(E.handle(store, 'GET', '/api/search', {}, new URLSearchParams('q=login')).data.results.length, 2);
  assert.equal(E.handle(store, 'GET', '/api/nothing', {}), null);
});

test('the app builds its pages without inserting HTML from data', () => {
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(fs.readFileSync(path.join(root, 'site/app/app.js'), 'utf8')));
});
