/* Inkhorn's app: record, upload or paste a meeting, then read the summary, decisions and action items.
   On GitHub Pages (or with #demo) it runs a demo with made-up meetings: the same code as the server,
   on a pretend disk in this browser tab. Nothing is recorded or sent anywhere. */
(function () {
  'use strict';
  var E = window.InkhornEngine;
  var N = E.notes;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('inkhorn-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('inkhorn-demo') === '1'; } catch (e) { return false; } })();
  var S = null;
  var route = { view: 'meetings', arg: null };
  var ui = { busy: false, title: '', date: '', consent: false, withCall: false, pasted: '', q: '', results: null, showDone: false, renaming: null, transcriptOpen: false };
  var rec = null; // the recording under way, if any. Without the call's own sound, echo cancellation is off so the microphone also hears a call on the speakers.
  var $ = function (id) { return document.getElementById(id); };

  /* ------------------------------------------------------------ small helpers */
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v;
      else if (k === 'class') n.className = v;
      else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v);
      else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(text) {
    var t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.hidden = true; }, 4600);
  }
  var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dateText(d) { return new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric' }); }
  function length(sec) { if (!sec) return ''; var m = Math.round(sec / 60); return m < 60 ? Math.max(1, m) + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' min'; }
  var meeting = function (id) { return S.meetings.filter(function (m) { return m.id === id; })[0] || null; };
  function head(title, acts) { return el('div', { class: 'head' }, [el('h1', { text: title }), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  var mine = function (a) { var me = (S.settings.yourName || '').trim().toLowerCase(); return Boolean(me) && Boolean(a.owner) && a.owner.toLowerCase().split(/\s+/)[0] === me.split(/\s+/)[0]; };
  async function copy(text, done) {
    try { await navigator.clipboard.writeText(text); toast(done); } catch (e) { toast('Copying didn\'t work in this browser. Download the notes instead.'); }
  }
  function download(name, text, type) {
    var a = el('a', { href: URL.createObjectURL(new Blob([text], { type: type })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
  }

  /* ------------------------------------------------------------ talking to the server, or the demo */
  async function api(method, path, body, headers) {
    if (DEMO) return demo(method, path, body);
    var raw = body instanceof Blob;
    var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Inkhorn': '1' }, body !== undefined && !raw ? { 'Content-Type': 'application/json' } : {}, headers || {}), body: body === undefined ? undefined : raw ? body : JSON.stringify(body) });
    var data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (res.status === 401) { showLogin(data.passwordSet); throw new Error(data.error || 'Please sign in.'); }
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
    if (data.meetings) { S = data; watch(); }
    return data;
  }
  async function act(method, path, body, done) {
    try { var r = await api(method, path, body); if (done) toast(done); render(); return r; } catch (e) { toast(e.message); return null; }
  }
  // While a meeting is being worked on, look again every few seconds.
  var watching = null;
  function watch() {
    var busy = S.meetings.some(function (m) { return m.status === 'transcribing' || m.status === 'writing'; });
    if (!busy || watching) return;
    watching = setTimeout(async function () {
      watching = null;
      try { await api('GET', '/api/state'); var f = document.activeElement; if (!rec && !(f && f.matches && f.matches('input, textarea'))) render(); } catch (e) { /* try again next time */ }
    }, 3000);
  }

  /* ------------------------------------------------------------ the demo */
  var D = null;
  function demoState() { return JSON.parse(JSON.stringify(E.appState(D, { passwordSet: true, demo: true, aiKey: 'demo', sttKey: 'demo' }))); }
  async function demo(method, path, body) {
    var parts = path.split('?');
    var route = parts[0];
    var data = {};
    if (/^\/api\/meetings\/(audio|paste)$/.test(route) || /\/again$/.test(route)) throw new Error('In the demo, nothing is recorded or sent to an AI, so new notes can\'t be written. With your own keys, recording, uploads and pasted transcripts all work.');
    if (route !== '/api/state') { var r = E.handle(D, method, route, body, new URLSearchParams(parts[1] || '')); if (!r) throw new Error('Not found.'); data = r.data; }
    S = Object.assign(demoState(), data);
    return S;
  }
  function ago(n) { var d = new Date(); d.setDate(d.getDate() - n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function demoSeed() {
    D = new E.Store('demo');
    D.setSettings({ yourName: 'Sam' });
    var add = function (title, date, source, minutes, transcript, notes) {
      var m = D.create({ title: title, date: date, source: source, transcript: N.parseTranscript(transcript) });
      D.setNotes(m.id, notes);
      m.duration = minutes * 60;
      return m;
    };
    add('Pricing sync', ago(9), 'pasted', 17, 'Priya  0:12\nLet\'s settle the starter plan before the launch review.\n\nDev  0:31\nI\'d keep it at the current price. Changing it now means new screenshots everywhere.\n\nSam  0:55\nAgreed. Support gets fewer questions if nothing moves.\n\nPriya  1:20\nThen it stays. Dev, can you update the comparison table on the pricing page?\n\nDev  1:34\nYes, by next Tuesday.', { summary: 'The starter plan keeps its current price through the launch. Dev will update the comparison table on the pricing page.', decisions: ['The starter plan stays at the current price.'], actions: [{ task: 'Update the comparison table on the pricing page', owner: 'Dev', due: 'next Tuesday' }], questions: [] });
    var weekly = add('Weekly team call', ago(5), 'recorded', 31, 'WEBVTT\n\n1\n00:00:08.000 --> 00:00:12.000\n<v Priya>Quick round. Sam, how are support numbers?</v>\n\n2\n00:00:14.000 --> 00:00:22.000\n<v Sam>Down a little this week. Most questions are about invoices, so I\'d like a help article for that.</v>\n\n3\n00:00:24.000 --> 00:00:30.000\n<v Priya>Good idea. Can you write it this week?</v>\n\n4\n00:00:31.000 --> 00:00:33.000\n<v Sam>Yes, by Thursday.</v>\n\n5\n00:00:36.000 --> 00:00:44.000\n<v Dev>Pricing page copy needs one more pass before the review. I\'ll ask legal to look at the refund line.</v>', { summary: 'Support questions are down a little, mostly about invoices. Sam will write a help article on invoices, and Dev will get legal to check the refund line on the pricing page.', decisions: [], actions: [{ task: 'Write a help article about invoices', owner: 'Sam', due: 'Thursday' }, { task: 'Ask legal to check the refund line on the pricing page', owner: 'Dev', due: '' }], questions: [] });
    D.setAction(weekly.id, 0, { done: true });
    add('Launch review', ago(1), 'recorded', 23, 'WEBVTT\n\n1\n00:00:42.000 --> 00:00:45.000\n<v Priya>Let\'s lock the launch for the 14th.</v>\n\n2\n00:00:51.000 --> 00:00:55.000\n<v Dev>I\'ll have the pricing page ready by Friday.</v>\n\n3\n00:01:07.000 --> 00:01:10.000\n<v Sam>Support needs the FAQ before then.</v>\n\n4\n00:01:15.000 --> 00:01:19.000\n<v Priya>Sam, can you draft that FAQ? You know the questions best.</v>\n\n5\n00:01:20.000 --> 00:01:23.000\n<v Sam>Sure, I\'ll have a draft by Wednesday.</v>\n\n6\n00:01:31.000 --> 00:01:38.000\n<v Priya>And who briefs the support team? Let\'s say Thursday, once the FAQ is in.</v>\n\n7\n00:01:40.000 --> 00:01:42.000\n<v Sam>I can do that too.</v>\n\n8\n00:02:02.000 --> 00:02:09.000\n<v Dev>One thing we haven\'t decided: do we email the beta list on launch day or the day before?</v>', { summary: 'Launch is set for the 14th. The pricing page and the FAQ come first, then the support team gets briefed. When to email the beta list is still open.', decisions: ['Launch on the 14th.'], actions: [{ task: 'Get the pricing page ready', owner: 'Dev', due: 'Friday' }, { task: 'Draft the launch FAQ', owner: 'Sam', due: 'Wednesday' }, { task: 'Brief the support team on the launch', owner: 'Sam', due: 'Thursday' }], questions: ['Email the beta list on launch day, or the day before?'] });
  }

  /* ------------------------------------------------------------ recording in the browser */
  async function startRecording() {
    if (DEMO) { toast('In the demo, nothing is recorded. With your own keys, this records the call on this computer.'); return; }
    if (!ui.consent) { toast('Tick the box to confirm everyone knows you\'re recording.'); return; }
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('This browser can\'t record. Upload a recording or paste a transcript instead.'); return; }
    var mic, screen = null;
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: ui.withCall, noiseSuppression: true } }); } catch (e) { toast('Inkhorn needs your microphone to record. Allow it in your browser, then try again.'); return; }
    if (ui.withCall) {
      try { screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }); } catch (e) { mic.getTracks().forEach(function (t) { t.stop(); }); toast('Recording didn\'t start: the call\'s sound wasn\'t shared.'); return; }
      if (!screen.getAudioTracks().length) { mic.getTracks().forEach(function (t) { t.stop(); }); screen.getTracks().forEach(function (t) { t.stop(); }); toast('That share had no sound. In Chrome or Edge, share the tab with your call and turn on "Share tab audio".'); return; }
    }
    var ctx = new (window.AudioContext || window.webkitAudioContext)();
    var dest = ctx.createMediaStreamDestination();
    ctx.createMediaStreamSource(mic).connect(dest);
    if (screen) ctx.createMediaStreamSource(new MediaStream(screen.getAudioTracks())).connect(dest);
    var type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].filter(function (t) { return MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t); })[0] || '';
    var recorder = new MediaRecorder(dest.stream, Object.assign({ audioBitsPerSecond: 32000 }, type ? { mimeType: type } : {}));
    rec = { recorder: recorder, chunks: [], started: Date.now(), stop: function () { [mic, screen].forEach(function (s) { if (s) s.getTracks().forEach(function (t) { t.stop(); }); }); ctx.close(); } };
    recorder.ondataavailable = function (ev) { if (ev.data && ev.data.size) rec.chunks.push(ev.data); };
    if (screen) screen.getAudioTracks()[0].addEventListener('ended', function () { if (rec) stopRecording(); });
    recorder.start(1000);
    rec.timer = setInterval(function () { var n = document.querySelector('.rec-time'); if (n && rec) n.textContent = N.clock((Date.now() - rec.started) / 1000); }, 500);
    $('rec-side').hidden = false;
    render();
  }
  function stopRecording() {
    if (!rec) return;
    var r = rec;
    r.recorder.onstop = async function () {
      r.stop();
      clearInterval(r.timer);
      var mime = (r.recorder.mimeType || 'audio/webm').split(';')[0];
      var ext = mime === 'audio/mp4' ? '.m4a' : mime === 'audio/ogg' ? '.ogg' : '.webm';
      var blob = new Blob(r.chunks, { type: mime });
      rec = null; $('rec-side').hidden = true;
      await sendAudio(blob, 'meeting' + ext, 'recorded');
    };
    r.recorder.stop();
  }
  async function sendAudio(blob, name, source) {
    ui.busy = source === 'recorded' ? 'Saving the recording…' : 'Uploading…'; render();
    try {
      var q = '?source=' + source + '&date=' + encodeURIComponent(ui.date || today()) + (ui.title.trim() ? '&title=' + encodeURIComponent(ui.title.trim()) : '');
      var r = await api('POST', '/api/meetings/audio' + q, blob, { 'X-Filename': name });
      ui.busy = false; ui.title = ''; ui.consent = false;
      location.hash = '#/m/' + r.id;
    } catch (e) { ui.busy = false; toast(e.message); render(); }
  }
  window.addEventListener('beforeunload', function (ev) { if (rec) { ev.preventDefault(); ev.returnValue = ''; } });

  /* ------------------------------------------------------------ meetings */
  function statusBadge(m) {
    if (m.status === 'ready') return null;
    return el('span', { class: 'badge ' + (m.status === 'failed' ? 'bad' : 'work'), text: m.status === 'failed' ? 'Couldn\'t finish' : m.status === 'transcribing' ? 'Turning speech into text' : 'Writing notes' });
  }
  function viewMeetings() {
    if (!S.meetings.length) return [head('Meetings'), el('section', { class: 'card empty' }, [el('h2', { text: 'No meetings yet' }), el('p', { class: 'mute', text: 'Record a call, upload a recording, or paste the transcript Zoom, Teams or Meet gave you. Inkhorn writes the summary and the action items.' }), el('a', { class: 'btn primary', href: '#/new', text: 'Add your first meeting' })])];
    var list = S.meetings.slice().sort(function (a, b) { return b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt); });
    return [
      head('Meetings', [el('a', { class: 'btn primary', href: '#/new', text: 'New meeting' })]),
      el('div', { class: 'mlist' }, list.map(function (m) {
        var open = m.notes ? m.notes.actions.filter(function (a) { return !a.done; }).length : 0;
        return el('a', { class: 'mrow', href: '#/m/' + m.id }, [
          el('span', { class: 'when num', text: dateText(m.date) }),
          el('span', { class: 'what' }, [el('b', { text: m.title }), statusBadge(m), m.notes && m.notes.summary ? el('span', { class: 'sub', text: m.notes.summary }) : m.error ? el('span', { class: 'sub', text: m.error }) : null]),
          el('span', { class: 'meta' }, [m.duration ? el('span', { class: 'num', text: length(m.duration) }) : null, open ? el('span', { class: 'open', text: plural(open, 'open item') }) : null]),
        ]);
      })),
    ];
  }

  function viewNew() {
    var title = el('input', { value: ui.title, maxlength: '100', placeholder: 'Leave it empty and Inkhorn will name it', oninput: function (ev) { ui.title = ev.target.value; } });
    var date = el('input', { type: 'date', value: ui.date || today(), max: today(), onchange: function (ev) { ui.date = ev.target.value; } });
    var consent = el('input', { type: 'checkbox', id: 'consent', checked: ui.consent, onchange: function (ev) { ui.consent = ev.target.checked; render(); } });
    var withCall = el('input', { type: 'checkbox', checked: ui.withCall, onchange: function (ev) { ui.withCall = ev.target.checked; } });
    var announce = 'Hi everyone, I\'m recording this call so I can take notes with Inkhorn. Let me know if you\'d rather I didn\'t.';
    var file = el('input', { type: 'file', accept: 'audio/*,video/mp4,.m4a,.mp3,.wav,.webm,.ogg,.mp4', class: 'visually-hidden', id: 'audio-file', onchange: function (ev) {
      var f = ev.target.files[0]; ev.target.value = '';
      if (!f) return;
      if (DEMO) { toast('In the demo, nothing is uploaded. With your own keys, Inkhorn turns the recording into notes.'); return; }
      if (!ui.title.trim()) ui.title = f.name.replace(/\.[^.]+$/, '').slice(0, 100);
      sendAudio(f, f.name, 'uploaded');
    } });
    var tfile = el('input', { type: 'file', accept: '.vtt,.srt,.txt,text/plain,text/vtt', class: 'visually-hidden', id: 'text-file', onchange: async function (ev) {
      var f = ev.target.files[0]; ev.target.value = '';
      if (!f) return;
      if (f.size > 5e6) { toast('That transcript is too big.'); return; }
      ui.pasted = await f.text();
      if (!ui.title.trim()) ui.title = f.name.replace(/\.[^.]+$/, '').slice(0, 100);
      render();
    } });
    var pasted = el('textarea', { rows: '8', id: 'pasted', placeholder: 'Priya: Let\'s lock the launch for the 14th.\nDev: I\'ll have the pricing page ready by Friday.', value: ui.pasted, oninput: function (ev) { ui.pasted = ev.target.value; } });
    var preview = ui.pasted.trim() ? N.parseTranscript(ui.pasted) : [];
    var speakers = preview.map(function (l) { return l.speaker; }).filter(function (s, i, a) { return s && a.indexOf(s) === i; });
    return [
      head('New meeting'),
      ui.busy ? el('section', { class: 'card busy', role: 'status' }, [el('span', { class: 'spin', 'aria-hidden': 'true' }), el('p', { text: ui.busy })]) : null,
      el('section', { class: 'card two-fields' }, [field('Name', title), field('Date', date)]),
      el('section', { class: 'card form' + (rec ? ' live' : '') }, rec ? [
        el('h2', { text: 'Record a call' }),
        el('div', { class: 'recording' }, [el('span', { class: 'dot', 'aria-hidden': 'true' }), el('b', { class: 'rec-time num', text: N.clock((Date.now() - rec.started) / 1000) }), el('span', { text: 'Recording. Keep this tab open.' }), el('button', { class: 'btn primary', type: 'button', text: 'Stop and write notes', onclick: stopRecording })]),
      ] : [
        el('h2', { text: 'Record a call' }),
        el('p', { class: 'mute', text: 'Inkhorn records on this computer: your microphone, and the call\'s sound too if you share it. For a meeting in a room, the microphone is enough.' }),
        el('p', { class: 'hint', text: 'In many places the law says everyone must agree to being recorded. Ask at the start. You can paste this into the call\'s chat:' }),
        el('div', { class: 'announce' }, [el('span', { text: announce }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { copy(announce, 'Copied. Paste it into the call\'s chat.'); } })]),
        el('label', { class: 'check' }, [consent, 'Everyone on this call knows I\'m recording it']),
        el('label', { class: 'check' }, [withCall, 'Include the call\'s sound (in Chrome or Edge, share the call\'s tab with its audio)']),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', disabled: !ui.consent || Boolean(ui.busy), text: 'Start recording', onclick: startRecording })]),
      ]),
      el('section', { class: 'card form' }, [
        el('h2', { text: 'Upload a recording' }),
        el('p', { class: 'mute', text: 'An MP3, M4A, MP4, WAV, WebM or OGG file, like the recording Zoom saves or a voice memo, up to 300 MB.' }),
        el('div', { class: 'acts' }, [file, el('label', { class: 'btn', for: 'audio-file', text: 'Choose a recording' })]),
      ]),
      el('section', { class: 'card form' }, [
        el('h2', { text: 'Paste a transcript' }),
        el('p', { class: 'mute', text: 'Zoom, Teams and Meet can save a transcript with everyone\'s names. Paste it, or open the .vtt, .srt or .txt file. No speech-to-text key needed.' }),
        pasted,
        preview.length ? el('p', { class: 'hint', text: plural(preview.length, 'line') + (speakers.length ? ', ' + plural(speakers.length, 'speaker') + ': ' + speakers.slice(0, 6).join(', ') + (speakers.length > 6 ? '…' : '') : ', no speaker names found') }) : null,
        el('div', { class: 'acts' }, [tfile, el('label', { class: 'btn', for: 'text-file', text: 'Open a file' }), el('button', { class: 'btn primary', type: 'button', disabled: Boolean(ui.busy), text: 'Write notes', onclick: async function () {
          if (!ui.pasted.trim()) { toast('Paste the transcript first.'); return; }
          try {
            var r = await api('POST', '/api/meetings/paste', { title: ui.title, date: ui.date || today(), text: ui.pasted });
            ui.pasted = ''; ui.title = '';
            location.hash = '#/m/' + r.id;
          } catch (e) { toast(e.message); }
        } })]),
      ]),
      S.settings.ai.hasKey && S.settings.stt.hasKey ? null : el('p', { class: 'hint', text: 'Notes need an AI key, and recordings need a speech-to-text key. Add them in Settings.' }),
    ];
  }

  function actionRow(m, a, i, withMeeting) {
    var box = el('input', { type: 'checkbox', checked: a.done, 'aria-label': (a.done ? 'Mark not done: ' : 'Mark done: ') + a.task, onchange: function (ev) { act('PUT', '/api/meetings/' + m.id + '/actions/' + i, { done: ev.target.checked }); } });
    return el('li', { class: 'action' + (a.done ? ' done' : '') }, [box, el('span', { class: 'task' }, [el('span', { class: 'what', text: a.task }), el('span', { class: 'who' }, [a.owner ? el('b', { class: mine(a) ? 'me' : '', text: a.owner }) : el('span', { class: 'mute', text: 'No owner named' }), a.due ? el('span', { class: 'mute', text: ' · ' + a.due }) : null, withMeeting ? el('a', { href: '#/m/' + m.id, text: m.title }) : null])])]);
  }

  function viewMeeting(m) {
    if (!m) return [head('That meeting isn\'t here any more'), el('a', { class: 'btn', href: '#/', text: 'Back to meetings' })];
    var n = m.notes;
    var speakers = m.transcript.map(function (l) { return l.speaker; }).filter(function (s, i, a) { return s && a.indexOf(s) === i; });
    var audio = m.hasAudio && !DEMO ? el('audio', { controls: true, preload: 'none', src: '/api/meetings/' + m.id + '/audio', class: 'player' }) : null;
    var title = ui.renaming === 'title'
      ? el('form', { class: 'inline head', onsubmit: function (ev) { ev.preventDefault(); ui.renaming = null; act('PUT', '/api/meetings/' + m.id, { title: ev.target.elements[0].value }); } }, [el('input', { value: m.title, maxlength: '100', 'aria-label': 'Meeting name' }), el('button', { class: 'btn small primary', type: 'submit', text: 'Save' }), el('button', { class: 'btn small', type: 'button', text: 'Cancel', onclick: function () { ui.renaming = null; render(); } })])
      : head(m.title, [el('button', { class: 'btn small', type: 'button', text: 'Rename', onclick: function () { ui.renaming = 'title'; render(); } })]);
    var out = [
      el('p', { class: 'crumb' }, [el('a', { href: '#/', text: 'Meetings' })]),
      title,
      el('p', { class: 'mute meta-line', text: [dateText(m.date), length(m.duration), m.source === 'recorded' ? 'Recorded in Inkhorn' : m.source === 'uploaded' ? 'From a recording' : 'From a transcript', speakers.length ? plural(speakers.length, 'speaker') : ''].filter(Boolean).join(' · ') }),
    ];
    if (m.status === 'transcribing' || m.status === 'writing') out.push(el('section', { class: 'card busy', role: 'status' }, [el('span', { class: 'spin', 'aria-hidden': 'true' }), el('p', { text: (m.status === 'transcribing' ? 'Turning speech into text.' : 'Writing the notes.') + ' This page updates by itself, and you can leave it and come back.' })]));
    if (m.status === 'failed') out.push(el('section', { class: 'card notice bad' }, [el('p', { text: m.error }), el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: function () { act('POST', '/api/meetings/' + m.id + '/again', undefined, 'Trying again.'); } })]));
    if (n) {
      var open = n.actions.filter(function (a) { return !a.done; }).length;
      out.push(el('section', { class: 'card notes' }, [
        el('h2', { text: 'Summary' }), el('p', { class: 'summary', text: n.summary || 'No summary.' }),
        n.decisions.length ? el('h2', { text: 'Decisions' }) : null,
        n.decisions.length ? el('ul', { class: 'dec' }, n.decisions.map(function (d) { return el('li', { text: d }); })) : null,
        el('h2', {}, ['Action items', n.actions.length ? el('span', { class: 'mute small', text: ' ' + (open ? open + ' open' : 'all done') }) : null]),
        n.actions.length ? el('ul', { class: 'actions' }, n.actions.map(function (a, i) { return actionRow(m, a, i); })) : el('p', { class: 'mute', text: 'No action items.' }),
        n.questions.length ? el('h2', { text: 'Still open' }) : null,
        n.questions.length ? el('ul', { class: 'dec' }, n.questions.map(function (q) { return el('li', { text: q }); })) : null,
        el('p', { class: 'hint', text: 'Written by AI from the transcript. Check anything important against what was said.' }),
      ]));
      out.push(el('div', { class: 'acts' }, [
        el('button', { class: 'btn primary', type: 'button', text: 'Copy for an email', onclick: function () { copy(N.notesText(m), 'Copied. Paste it into an email.'); } }),
        el('button', { class: 'btn', type: 'button', text: 'Download (Markdown)', onclick: function () { if (DEMO) download(m.date + '-notes.md', N.notesMarkdown(m, { transcript: true }), 'text/markdown'); else location.href = '/api/meetings/' + m.id + '/notes.md?transcript=1'; } }),
        m.status === 'ready' ? el('button', { class: 'btn', type: 'button', text: 'Write the notes again', onclick: function () { act('POST', '/api/meetings/' + m.id + '/again', undefined, 'Writing the notes again.'); } }) : null,
      ]));
    }
    if (speakers.length) {
      out.push(el('section', { class: 'card' }, [el('h2', { text: 'Speakers' }), el('p', { class: 'hint', text: 'Give a speaker a name, and it changes everywhere in this meeting, action items included.' }),
        el('ul', { class: 'speakers' }, speakers.map(function (s) {
          var turns = m.transcript.filter(function (l) { return l.speaker === s; }).length;
          if (ui.renaming === 'speaker:' + s) return el('li', {}, [el('form', { class: 'inline', onsubmit: function (ev) { ev.preventDefault(); ui.renaming = null; act('POST', '/api/meetings/' + m.id + '/speakers', { from: s, to: ev.target.elements[0].value }, 'Renamed.'); } }, [el('input', { value: /^Speaker \d+$/.test(s) ? '' : s, placeholder: 'Their name', maxlength: '60', 'aria-label': 'New name for ' + s }), el('button', { class: 'btn small primary', type: 'submit', text: 'Save' }), el('button', { class: 'btn small', type: 'button', text: 'Cancel', onclick: function () { ui.renaming = null; render(); } })])]);
          return el('li', {}, [el('b', { text: s }), el('span', { class: 'mute', text: plural(turns, 'turn') }), el('button', { class: 'link', type: 'button', text: 'Rename', 'aria-label': 'Rename ' + s, onclick: function () { ui.renaming = 'speaker:' + s; render(); } })]);
        }))]));
    }
    if (m.transcript.length) {
      var lines = ui.transcriptOpen ? m.transcript : m.transcript.slice(0, 8);
      out.push(el('section', { class: 'card' }, [
        el('div', { class: 'head small' }, [el('h2', { text: 'Transcript' }), audio]),
        el('ol', { class: 'transcript' }, lines.map(function (l) {
          var time = l.t !== null ? (audio ? el('button', { class: 'link num', type: 'button', text: N.clock(l.t), onclick: function () { audio.currentTime = l.t; audio.play(); } }) : el('span', { class: 'num mute', text: N.clock(l.t) })) : el('span');
          return el('li', {}, [time, el('p', {}, [l.speaker ? el('b', { text: l.speaker + ' ' }) : null, l.text])]);
        })),
        m.transcript.length > 8 ? el('button', { class: 'btn small', type: 'button', text: ui.transcriptOpen ? 'Show less' : 'Show all ' + m.transcript.length + ' lines', onclick: function () { ui.transcriptOpen = !ui.transcriptOpen; render(); } }) : null,
      ]));
    }
    out.push(el('div', { class: 'acts end' }, [el('button', { class: 'btn danger', type: 'button', text: 'Delete this meeting', onclick: async function () { if (!confirm('Delete "' + m.title + '", its notes and transcript?')) return; var r = await act('DELETE', '/api/meetings/' + m.id, undefined, 'Deleted.'); if (r) location.hash = '#/'; } })]));
    return out;
  }

  function viewActions() {
    var all = [];
    S.meetings.slice().sort(function (a, b) { return b.date.localeCompare(a.date); }).forEach(function (m) { (m.notes ? m.notes.actions : []).forEach(function (a, i) { all.push({ m: m, a: a, i: i }); }); });
    var open = all.filter(function (x) { return !x.a.done; });
    var yours = open.filter(function (x) { return mine(x.a); });
    var others = open.filter(function (x) { return !mine(x.a); });
    var done = all.filter(function (x) { return x.a.done; });
    var list = function (xs) { return el('ul', { class: 'actions' }, xs.map(function (x) { return actionRow(x.m, x.a, x.i, true); })); };
    return [
      head('Action items', [el('label', { class: 'check' }, [el('input', { type: 'checkbox', checked: ui.showDone, onchange: function (ev) { ui.showDone = ev.target.checked; render(); } }), 'Show done'])]),
      !all.length ? el('section', { class: 'card empty' }, [el('p', { class: 'mute', text: 'Action items from your meetings will show here.' })]) : null,
      yours.length ? el('section', { class: 'card' }, [el('h2', { text: 'Yours' }), list(yours)]) : null,
      others.length ? el('section', { class: 'card' }, [el('h2', { text: yours.length ? 'Everyone else\'s' : 'Open' }), list(others)]) : null,
      all.length && !open.length ? el('section', { class: 'card' }, [el('p', { text: 'Everything is done.' })]) : null,
      !S.settings.yourName && all.length ? el('p', { class: 'hint', text: 'Add your name in Settings to see your own action items first.' }) : null,
      ui.showDone && done.length ? el('section', { class: 'card' }, [el('h2', { text: 'Done' }), list(done)]) : null,
    ];
  }

  function viewSearch() {
    var input = el('input', { type: 'search', id: 'q', value: ui.q, placeholder: 'A word or phrase, like "pricing page"', 'aria-label': 'Search meetings' });
    var where = { summary: 'Summary', decision: 'Decision', action: 'Action item', transcript: 'Transcript' };
    return [
      head('Search'),
      el('form', { class: 'searchbar', onsubmit: async function (ev) {
        ev.preventDefault();
        ui.q = input.value;
        try { var r = await api('GET', '/api/search?q=' + encodeURIComponent(ui.q)); ui.results = r.results; } catch (e) { toast(e.message); }
        render();
      } }, [input, el('button', { class: 'btn primary', type: 'submit', text: 'Search' })]),
      ui.results === null ? el('p', { class: 'hint', text: 'Searches every meeting\'s notes and transcript.' }) : !ui.results.length ? el('p', { class: 'mute', text: 'Nothing found for "' + ui.q + '". Try fewer words, or one word.' }) : el('ul', { class: 'results' }, ui.results.map(function (r) {
        return el('li', {}, [el('a', { href: '#/m/' + r.id }, [el('b', { text: r.title })]), el('span', { class: 'mute', text: ' · ' + dateText(r.date) }), el('span', { class: 'where', text: where[r.where] + (r.where === 'transcript' && r.t !== null ? ' at ' + N.clock(r.t) : '') + (r.speaker ? ', ' + r.speaker : '') }), el('p', { text: r.snippet })]);
      })),
    ];
  }

  function viewSettings() {
    var s = S.settings;
    var name = el('input', { value: s.yourName, maxlength: '60', placeholder: 'Your first name, as people say it in meetings' });
    var keep = el('input', { type: 'checkbox', checked: s.keepAudio });
    var sttProvider = el('select', { disabled: s.stt.keyFromServer }, [el('option', { value: 'openai', selected: s.stt.provider === 'openai', text: 'OpenAI (no speaker names)' }), el('option', { value: 'deepgram', selected: s.stt.provider === 'deepgram', text: 'Deepgram (tells speakers apart)' })]);
    var sttKey = el('input', { type: 'password', autocomplete: 'off', placeholder: s.stt.hasKey ? 'A key is saved. Type a new one to replace it.' : 'Paste your key', disabled: s.stt.keyFromServer });
    var sttModel = el('input', { value: s.stt.model, maxlength: '80', placeholder: 'Leave it empty for the default' });
    var lang = el('input', { value: s.stt.language, maxlength: '10', placeholder: 'Leave it empty to detect it' });
    var provider = el('select', { disabled: s.ai.keyFromServer }, [el('option', { value: 'anthropic', selected: s.ai.provider === 'anthropic', text: 'Claude (Anthropic)' }), el('option', { value: 'openai', selected: s.ai.provider === 'openai', text: 'OpenAI' })]);
    var key = el('input', { type: 'password', autocomplete: 'off', placeholder: s.ai.hasKey ? 'A key is saved. Type a new one to replace it.' : 'Paste your API key', disabled: s.ai.keyFromServer });
    var model = el('input', { value: s.ai.model, maxlength: '80', placeholder: 'Leave it empty for the default' });
    return [
      head('Settings'),
      el('section', { class: 'card form' }, [el('h2', { text: 'You' }), field('Your name', name, 'So the notes can name you, and your action items come first.'),
        el('label', { class: 'check' }, [keep, 'Keep recordings after the transcript is made, to play them back']),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { act('PUT', '/api/settings', { yourName: name.value, keepAudio: keep.checked }, 'Saved.'); } })])]),
      el('section', { class: 'card form' }, [el('h2', { text: 'Speech to text' }),
        s.stt.keyFromServer ? el('p', { class: 'mute', text: 'This key is set on the server, so it can\'t be changed here.' }) : null,
        field('Service', sttProvider), field('Key', sttKey, 'Kept on your server. It never comes back to this page.'), field('Model', sttModel, 'Optional.'), field('Language', lang, 'Optional, as a code like en or es.'),
        el('p', { class: 'hint', text: 'Recordings go to this service to be turned into text. Pasted transcripts don\'t.' }),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { var b = { stt: { model: sttModel.value, language: lang.value } }; if (!s.stt.keyFromServer) { b.stt.provider = sttProvider.value; if (sttKey.value) b.stt.key = sttKey.value; } act('PUT', '/api/settings', b, 'Saved.'); } })])]),
      el('section', { class: 'card form' }, [el('h2', { text: 'Notes' }),
        s.ai.keyFromServer ? el('p', { class: 'mute', text: 'This key is set on the server, so it can\'t be changed here.' }) : null,
        field('Service', provider), field('Key', key, 'Kept on your server. It never comes back to this page.'), field('Model', model, 'Optional.'),
        el('p', { class: 'hint', text: 'The transcript goes to this service to write the notes, and nothing else does.' }),
        el('div', { class: 'acts' }, [el('button', { class: 'btn primary', type: 'button', text: 'Save', onclick: function () { var b = { ai: { model: model.value } }; if (!s.ai.keyFromServer) { b.ai.provider = provider.value; if (key.value) b.ai.key = key.value; } act('PUT', '/api/settings', b, 'Saved.'); } })])]),
      DEMO ? null : el('section', { class: 'card' }, [el('h2', { text: 'Sign out' }), el('button', { class: 'btn', type: 'button', text: 'Sign out', onclick: async function () { await fetch('/api/logout', { method: 'POST', headers: { 'X-Inkhorn': '1' } }); location.reload(); } })]),
    ];
  }

  /* ------------------------------------------------------------ sign-in and routing */
  function showLogin(passwordSet) {
    $('shell').hidden = true;
    $('login').hidden = false;
    $('login-error').textContent = passwordSet === false ? 'Inkhorn only opens on the computer it runs on until you set INKHORN_PASSWORD.' : '';
    $('login-password').focus();
  }
  $('login-form').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Inkhorn': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = {};
    try { data = await res.json(); } catch (e) { /* not JSON */ }
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    boot();
  });
  function readRoute() {
    var parts = location.hash.replace(/^#\/?/, '').split('/');
    if (parts[0] === 'm' && /^[a-f0-9]{12}$/.test(parts[1] || '')) route = { view: 'm', arg: parts[1] };
    else route = { view: ['new', 'actions', 'search', 'settings'].indexOf(parts[0]) >= 0 ? parts[0] : 'meetings', arg: null };
    ui.renaming = null;
  }
  function render() {
    if (!S) return;
    var main = $('main');
    var views = route.view === 'm' ? viewMeeting(meeting(route.arg)) : route.view === 'new' ? viewNew() : route.view === 'actions' ? viewActions() : route.view === 'search' ? viewSearch() : route.view === 'settings' ? viewSettings() : viewMeetings();
    main.replaceChildren.apply(main, views.filter(Boolean));
    var nav = route.view === 'm' ? 'meetings' : route.view;
    document.querySelectorAll('[data-nav]').forEach(function (a) { if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
    var open = 0;
    S.meetings.forEach(function (m) { if (m.notes) m.notes.actions.forEach(function (a) { if (!a.done && (!S.settings.yourName || mine(a))) open++; }); });
    $('open-count').textContent = open; $('open-count').hidden = !open;
  }
  window.addEventListener('hashchange', function () { var was = route.arg; readRoute(); if (route.arg !== was) ui.transcriptOpen = false; render(); window.scrollTo(0, 0); $('main').focus({ preventScroll: true }); });

  async function boot() {
    if (DEMO) { $('demo-bar').hidden = false; demoSeed(); S = demoState(); }
    else await api('GET', '/api/state');
    $('login').hidden = true;
    $('shell').hidden = false;
    readRoute();
    render();
  }
  boot().catch(function (e) { if (!$('login').hidden) return; document.body.appendChild(el('p', { class: 'error pad', text: e.message })); });
})();
