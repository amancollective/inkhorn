<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/inkhorn-logo-on-dark.svg">
    <img src="assets/brand/inkhorn-logo.svg" alt="Inkhorn" width="300">
  </picture>
</p>

<p align="center"><b>Be in the meeting, not in your notes.</b><br>Inkhorn turns a meeting into a short summary, the decisions, and every action item with its owner. Record the call in your browser, upload a recording, or paste the transcript Zoom, Teams or Meet gave you. It uses your own AI and speech-to-text keys, and you host it.</p>

<p align="center">
  <a href="https://amancollective.github.io/inkhorn/app/"><b>Try the demo</b></a> ·
  <a href="#install-it">Install it</a> ·
  <a href="#three-ways-to-bring-a-meeting-in">Recording and transcripts</a> ·
  <a href="#recording-people-fairly">Recording fairly</a>
</p>

![Inkhorn's notes for a launch review: a three-line summary, the decision to launch on the 14th, three action items with owners and days (two of them highlighted as yours), an open question, and the transcript with times and speaker names.](docs/example.png)

## What it does

In a meeting you can listen or you can type. Doing both, you miss the decision that mattered, or the task that was yours. Inkhorn takes the notes.

1. **Bring the meeting in.** Record it in your browser, upload the recording, or paste the call's transcript.
2. **Inkhorn writes it up.** A few minutes later you have a summary in plain words, the decisions, the action items with owners and days, and anything left open.
3. **Use the notes.** Tick off action items as they're done, copy the notes into an email in one press, download them as Markdown, and search every meeting you've had.

Also:

- **Your action items first.** Add your name in Settings and your own items are highlighted and listed first under **Action items**.
- **Speakers by name.** Pasted transcripts keep everyone's names. With a recording, Deepgram tells the speakers apart as "Speaker 1", "Speaker 2", and one rename puts the right name everywhere in that meeting.
- **Play back the moment.** If you keep recordings, every line of the transcript has a time you can press to hear it.
- **Nothing made up.** The AI is told to use only the transcript and to leave an owner blank rather than guess. The notes still say they were written by AI, so check anything important.

[Try the demo](https://amancollective.github.io/inkhorn/app/). It runs in your browser with three made-up meetings that are already written up: tick action items, rename a speaker, search, and copy the notes. Nothing is recorded or sent anywhere, so the demo can't write notes for a new meeting.

**What it doesn't do.** Inkhorn doesn't join your calls by itself or connect to your calendar: you start a recording, or bring the recording or transcript in after the call. It doesn't send the notes to anyone for you; you copy them into an email or a document. It's for one person, with one password.

## Three ways to bring a meeting in

**Record it.** Press **New meeting**, tick the box to confirm everyone knows you're recording, and press **Start recording**. Inkhorn records your microphone. To get everyone else's voices too, tick **Include the call's sound** and, when your browser asks, share the tab or window with your call and turn on its audio. This works in Chrome and Edge on a computer. Without it, Inkhorn hears what your microphone hears: right for a meeting in a room, and for a call on your speakers rather than headphones. Or upload the call's own recording afterwards. Keep the tab open while you record.

**Upload a recording.** An MP3, M4A, MP4, WAV, WebM or OGG file up to 300 MB, such as the recording Zoom saves or a voice memo.

**Paste a transcript.** Zoom, Teams and Google Meet can save a transcript of a call with everyone's names. Paste it, or open the `.vtt`, `.srt` or `.txt` file. Inkhorn reads WebVTT and SRT files, lines like `Priya: Let's lock it`, and Meet's layout with each name above what they said. This needs no speech-to-text key, and the names are right from the start.

## Recording people fairly

In many places the law says everyone in a conversation must agree to being recorded, and it's the polite thing to do everywhere. Inkhorn won't start recording until you tick **Everyone on this call knows I'm recording it**, and it gives you a line to paste into the call's chat:

> Hi everyone, I'm recording this call so I can take notes with Inkhorn. Let me know if you'd rather I didn't.

Inkhorn can't check that you asked. That part is yours.

## Install it

**To try it on your own computer:** you need [Node.js](https://nodejs.org) 22 or newer. Inkhorn has no other dependencies.

```bash
git clone https://github.com/amancollective/inkhorn.git
cd inkhorn
npm start
```

Open [http://localhost:8080](http://localhost:8080), go to **Settings**, and add your keys. Without a password Inkhorn only answers on that computer. Browsers allow recording on `localhost` or over HTTPS, so on another computer it needs HTTPS (Render gives you that).

**On Render:** fork this repository, then in [Render](https://render.com) choose **New**, then **Blueprint**, and pick your fork. You can leave the keys empty and add them in the app later. Your meetings are kept on a disk, which needs one of Render's paid plans. Sign in with the `INKHORN_PASSWORD` that Render made for you, under **Environment**.

**With Docker:**

```bash
docker build -t inkhorn .
docker run -d -p 8080:8080 -v inkhorn-data:/data \
  -e INKHORN_PASSWORD='choose-a-long-password' \
  inkhorn
```

Put it behind your usual HTTPS proxy, and set `INKHORN_TRUST_PROXY=1` if the proxy is on another machine.

## Your keys

Inkhorn uses two services, each with your own key, entered in **Settings** or set on the server. The keys stay on your server and never go to the browser.

**Speech to text** turns a recording into a transcript. It isn't used for pasted transcripts.

- **OpenAI** (the default): `whisper-1`, with times for each stretch of speech. It doesn't tell speakers apart, and takes recordings up to 25 MB, about an hour and a half recorded in Inkhorn. A key from [platform.openai.com](https://platform.openai.com).
- **Deepgram**: `nova-3`, which tells speakers apart and takes long recordings. A key from [deepgram.com](https://deepgram.com).

**Notes** come from [Anthropic](https://console.anthropic.com) (Claude) or OpenAI: `claude-opus-5-5` or `gpt-4.1` unless you name another model in Settings.

- **What's sent.** The recording goes to the speech-to-text service. The transcript, and your name if you added it, go to the notes service. Nothing else leaves your server.
- **What it costs.** You pay each service for what you use: speech to text by the minute of audio, notes by the length of the transcript. Writing the notes again costs another request.

## Settings

| Setting | What it does |
| --- | --- |
| `INKHORN_PASSWORD` | Your password. Needed on any server. Without it, Inkhorn only answers on the computer it runs on. |
| `INKHORN_AI_KEY` | Optional. Your Claude or OpenAI key for notes, instead of entering it in the app. |
| `INKHORN_AI_PROVIDER` | `anthropic` (the default) or `openai`. |
| `INKHORN_AI_MODEL` | Optional. A different model for notes. |
| `INKHORN_STT_KEY` | Optional. Your OpenAI or Deepgram key for recordings. |
| `INKHORN_STT_PROVIDER` | `openai` (the default) or `deepgram`. |
| `INKHORN_SECRET` | Optional. Signs your sign-in cookie. Set a long random value so sign-ins survive restarts. |
| `INKHORN_DATA_DIR` | Where everything is kept. Default `./data`. |
| `INKHORN_TRUST_PROXY` | Set to `1` behind a proxy such as Render's. |
| `PORT`, `HOST` | Where to listen. Default `127.0.0.1:8080`; use `HOST=0.0.0.0` on a server. |

Everything is kept in the data folder: `inkhorn.json` (meetings, transcripts and notes), `audio/` and `config.json` (settings and your keys, readable only by the account running Inkhorn). A recording is removed once its transcript is made, unless you turn on **Keep recordings** in Settings. Back up that folder.

## Making changes

```bash
npm test        # transcripts, notes (with pretend AI and speech-to-text services), search, the server and the browser copy
npm run build   # copy src/ into site/shared/engine.js after you change it; the demo uses that copy
```

See [CONTRIBUTING.md](CONTRIBUTING.md). A transcript file Inkhorn reads wrongly, with the names and words changed, is a very useful bug report.

## Want help?

Inkhorn is made by **Aman Dudeja**. If you'd like it set up for you or your team, get in touch at **[amandudeja.com](https://amandudeja.com)**.

## Licence

Inkhorn is released under the [GNU Affero General Public Licence v3.0](LICENSE). You can use it and change it for free. If you change it and offer it to other people as a hosted service, you must share your changes under the same licence. We chose the AGPL because people trust a note taker with what was said in private meetings, and they should always be able to see what a hosted copy does with their recordings.

The fonts are under the SIL Open Font Licence (see [site/fonts](site/fonts/README.md)). The demo's meetings and people are made up. Zoom, Teams, Meet, Deepgram and AI service names belong to their owners, and Inkhorn isn't connected with any of them. The Inkhorn name and logo identify this project; see [docs/brand.md](docs/brand.md) for how to use them.

## Contributing

Bug reports, ideas and fixes are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
