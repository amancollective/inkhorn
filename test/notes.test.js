import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript, transcriptText, readNotes, search, notesMarkdown, notesText, clock, notesPrompt } from '../src/notes.js';

test('Teams and Zoom transcripts (WebVTT) keep speakers and times, and join a speaker\'s lines', () => {
  const teams = parseTranscript('WEBVTT\n\nabc-1\n00:00:42.000 --> 00:00:45.000\n<v Priya Shah>Let\'s lock the launch.</v>\n\nabc-2\n00:00:45.500 --> 00:00:47.000\n<v Priya Shah>For the 14th.</v>\n\nabc-3\n00:01:07.000 --> 00:01:09.000\n<v Sam>Support needs the FAQ.</v>');
  assert.deepEqual(teams, [{ t: 42, speaker: 'Priya Shah', text: 'Let\'s lock the launch. For the 14th.' }, { t: 67, speaker: 'Sam', text: 'Support needs the FAQ.' }]);
  const zoom = parseTranscript('WEBVTT\r\n\r\n1\r\n00:00:01.000 --> 00:00:03.000\r\nPriya Shah: Hello all\r\n');
  assert.deepEqual(zoom, [{ t: 1, speaker: 'Priya Shah', text: 'Hello all' }]);
  assert.deepEqual(parseTranscript('1\n00:01:05,000 --> 00:01:06,000\nSubtitles with no names\n'), [{ t: 65, speaker: '', text: 'Subtitles with no names' }]);
});

test('plain text: "Name: words", "[time] Name: words", and Meet\'s name-above layout', () => {
  assert.deepEqual(parseTranscript('Priya: Let\'s go\n[1:07] Sam: Support needs the FAQ.\nA note with no speaker.'), [{ t: null, speaker: 'Priya', text: 'Let\'s go' }, { t: 67, speaker: 'Sam', text: 'Support needs the FAQ.' }, { t: null, speaker: '', text: 'A note with no speaker.' }]);
  assert.deepEqual(parseTranscript('Priya Shah  0:42\nLet\'s lock it.\n\nDev  0:51\nPricing by Friday.'), [{ t: 42, speaker: 'Priya Shah', text: 'Let\'s lock it.' }, { t: 51, speaker: 'Dev', text: 'Pricing by Friday.' }]);
  assert.deepEqual(parseTranscript('   \n\n'), []);
});

test('the transcript goes to the AI with times and names, and the AI is told not to guess', () => {
  assert.equal(transcriptText([{ t: 3725, speaker: 'Dev', text: 'Hi' }, { t: null, speaker: '', text: 'Bye' }]), '[1:02:05] Dev: Hi\nBye');
  assert.equal(clock(65), '1:05');
  assert.match(notesPrompt(), /leave the owner empty rather than guessing/);
  assert.match(notesPrompt({ yourName: 'Aisha' }), /recorded the meeting is Aisha/);
});

test('notes from the AI are checked and tidied', () => {
  const n = readNotes({ title: ' Launch\nreview ', summary: 'Done.', decisions: ['Ship', '', 7], actions: [{ task: 'Write FAQ', owner: 'Sam', due: 'Wed' }, { task: '' }, null], questions: 'not a list' });
  assert.equal(n.title, 'Launch review');
  assert.deepEqual(n.decisions, ['Ship', '7']);
  assert.deepEqual(n.actions, [{ task: 'Write FAQ', owner: 'Sam', due: 'Wed', done: false }]);
  assert.deepEqual(n.questions, []);
});

test('search finds words in notes and transcripts, newest first', () => {
  const meetings = [
    { id: 'a', title: 'Pricing sync', date: '2026-02-26', notes: readNotes({ summary: 'The starter plan keeps its price.', decisions: [], actions: [{ task: 'Update the pricing page', owner: 'Dev', due: '' }], questions: [] }), transcript: [{ t: 10, speaker: 'Dev', text: 'The pricing page needs copy.' }] },
    { id: 'b', title: 'Launch review', date: '2026-03-03', notes: null, transcript: [{ t: 5, speaker: 'Priya', text: 'After the Pricing Page is ready.' }] },
  ];
  const r = search(meetings, 'pricing page');
  assert.deepEqual(r.map((x) => `${x.id}:${x.where}`), ['b:transcript', 'a:action', 'a:transcript']);
  assert.equal(r[0].t, 5);
  assert.deepEqual(search(meetings, 'x'), []);
  assert.deepEqual(search([{ id: 'c', title: 'Café', date: '2026-01-01', notes: readNotes({ summary: 'Résumé review' }), transcript: [] }], 'resume')[0].where, 'summary');
});

test('notes copy out as Markdown or as plain text for an email', () => {
  const m = { title: 'Launch review', date: '2026-03-03', notes: readNotes({ summary: 'Launch is set.', decisions: ['Launch on the 14th.'], actions: [{ task: 'Draft the FAQ', owner: 'Sam', due: 'Wed' }, { task: 'Book the room', owner: '', due: '' }], questions: [] }), transcript: [{ t: 42, speaker: 'Priya', text: 'Let\'s go.' }] };
  m.notes.actions[1].done = true;
  const md = notesMarkdown(m, { transcript: true });
  assert.match(md, /^# Launch review\n\n2026-03-03/);
  assert.match(md, /- \[ \] Draft the FAQ \(Sam, Wed\)\n- \[x\] Book the room/);
  assert.match(md, /`0:42` \*\*Priya:\*\* Let's go\./);
  assert.ok(!/Open questions/.test(md));
  const text = notesText(m);
  assert.match(text, /^Notes: Launch review \(2026-03-03\)\n\nLaunch is set\.\n\nDecisions\n• Launch on the 14th\./);
});
