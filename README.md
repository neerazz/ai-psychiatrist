# AI Psychiatrist

A single-user AI reflection app with text chat, optional speech, topic tracking and an end-of-session summary. It is not medical care or an emergency service. Safety checks can miss urgent situations. If you are in immediate danger, contact local emergency services.

## Migrating from the legacy app

This is a replacement, not an in-place upgrade. The `web/` client and Fastify server replace the old `client/` UI and `src/` CLI. The 3D avatar, webcam/video panel, legacy settings panel, old persona and live audio workflow are gone. Voice now works one turn at a time. Old client commands, prompt files and configuration are not carried over.

There is no automatic import of old sessions. Keep a private backup of the old installation and records outside this checkout. Do not copy credentials, transcripts or recordings into the repository. If you need the old interface or data format, keep using the previous version separately.

## Setup

Use Node.js **22.19.0 or newer** with npm. Run commands from the repository root.

1. Export `AGENTIC_AUTOMATION_ROOT` as the absolute path of your primary private workspace, outside this checkout. Its `journal` folder must be a real directory. Check `readlink "$HOME/journal"`. If the link is absent, run `ln -s "$AGENTIC_AUTOMATION_ROOT/journal" "$HOME/journal"`. Never replace an occupied path. The app refuses to start if the link is missing, broken or points elsewhere.
2. Run `npm ci`. Export one provider key and its corresponding model ID from your shell or secret manager: `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL`, `OPENAI_API_KEY` and `OPENAI_MODEL`, or `GEMINI_API_KEY` and `GEMINI_MODEL`. Choose a model with tool calling available to your account. Do not rely on a `.env` file loading automatically.
3. Set `SESSION_TOKEN` to a fresh random secret of 32–128 letters, digits, underscores or hyphens. For example, run `export SESSION_TOKEN="$(openssl rand -hex 32)"` in a private shell. Keep its value available for the browser. Never put it in a URL or share it.
4. Run `npm run build` then `npm start`. Open `http://127.0.0.1:8787`, select a model, enter the server token and begin a session. `PORT` changes the server port. For development, `npm run dev` serves the UI at `http://localhost:5173`. Keep both servers on loopback.

Run `npm test` and `npm run typecheck` for local checks. Tests use synthetic sessions and do not require provider credentials.

## Where data goes

- The selected model receives the current conversation. Provider charges and retention policies may apply. This is not an offline app.
- The server saves plain-text JSON under `~/journal/YYYY/MM-Month/YYYY-MM-DD/psychiatrist/sessions/`, including transcripts in `details/`, outcomes in `system-of-record.json` and topic state in `topic-bucket.json`. Protect the journal and its backups. Turning off history does not disable saving.
- History sharing is off for each new session. Opting in shares up to five previous summaries and the latest active, pending and resolved topic labels, not prior transcripts or complete outcome records.
- Voice is a separate opt-in for each session. With voice off, replies stay silent and microphone input is disabled. With it on, replies play aloud. `VOICE_PROVIDER` selects `browser` (default), `openai` or `gemini`. Remote voice requires the corresponding API key and can send microphone audio for transcription and audio analysis, plus assistant text for synthesis, to a different provider from the chat model. Browser speech may also use cloud services.
