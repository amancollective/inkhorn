# Contributing to Inkhorn

Thanks for helping. Inkhorn keeps a record of what people said. Changes that keep that record honest (nothing recorded quietly, nothing made up, names only where they're known) are the easiest to accept.

## Before you start

- **Bugs:** open an issue with the "Something's broken" form. Say what you did, what you expected and what you saw.
- **Ideas:** open an issue with the "Idea" form before writing code, so we can agree on the shape first.
- **Small fixes** (typos, docs, a clear bug) can go straight to a pull request.

## Working on the code

You need [Node.js](https://nodejs.org) 22 or newer. There's nothing to install from npm: Inkhorn uses only what comes with Node.

```bash
npm run dev     # the app at http://localhost:8080
npm test        # run the tests (they use pretend AI and speech-to-text services)
npm run build   # after changing src/, copy it into the demo's engine
```

How it fits together:

| Path | What it does |
| --- | --- |
| `server.mjs` | The HTTP routes: the app, its API, uploads and the background work on each meeting. |
| `src/notes.js` | Reading transcripts (Zoom, Teams and Meet files, or plain text), the notes the AI is asked for, search, and copying notes out. |
| `src/ai.js` | Asks Claude or OpenAI for the summary, decisions and action items. |
| `src/stt.js` | Turns a recording into a transcript with OpenAI or Deepgram. |
| `src/store.js` | Meetings, recordings and settings, kept in the data folder. |
| `src/api.js` | The app's JSON API, shared by the server and the demo. |
| `site/app/` | The app. Also the demo. |
| `test/` | Tests using Node's built-in test runner and pretend services. |

## Guidelines

- **Nothing quietly.** Recording only starts after the person confirms everyone knows.
- **Nothing made up.** Notes come only from the transcript, and an owner is named only when the transcript says who.
- **No dependencies.** The server uses only Node; the pages use only the browser.
- **Plain language.** Messages and docs are read by people who aren't developers. Say what to do, not what went wrong inside.
- Add or update tests with your change, and run `npm test` before opening a pull request.

## Pull requests

Keep each one to a single change, describe what someone would see before and after, and add a screenshot for anything visual.

By contributing, you agree that your contribution is licensed under the [GNU Affero General Public Licence, version 3](LICENSE).

## Be kind

Assume good intent, keep feedback about the work, and help newcomers. Harassment of any kind isn't welcome here.
