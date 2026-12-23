# TASKS

Legend: `[x]` done · `[ ]` open

## T1 — Project scaffold
- [x] `package.json` (ESM, TS, strict), `tsconfig.json`, `vitest.config.ts`
- [x] `.gitignore` (secrets, `.env`, `input/`, `output/`, `.state/`, `node_modules/`, `dist/`)
- [x] `README.md`, `AGENTS.md`, `SPEC.md`, `TASKS.md`
- [x] `.env.example` documenting every runtime knob

**Acceptance:** `npm install` succeeds; `npm test` and `npm run typecheck` pass.

## T2 — Configuration & secrets
- [x] Dependency-free `.env` loader (`src/env.ts`), env wins over file
- [x] Typed config (`src/config.ts`) for watcher, ElevenLabs and Gemini
- [x] Secret file reader + masking (`src/secrets.ts`)
- [x] `npm run check` prints the resolved configuration with masked keys

**Acceptance:** `npm run check` shows the input dir, models and masked keys; a missing `INPUT_DIR`
fails with a clear message.

## T3 — Profile resolution
- [x] Profile key = filename before the first dash, case-insensitive match
- [x] `prompt.txt`, `output-dir-stt.txt`, `output-dir-summary.txt`, optional `profile.json`
- [x] Output file name = recording name without the audio extension

**Acceptance:** unit tests cover the key extraction, the case-insensitive match and the output names.

## T4 — Media & selection gates
- [x] `ffprobe` duration (`src/media.ts`)
- [x] Skip recordings ≤ `MIN_DURATION_SECONDS`; skip recordings > `MAX_DURATION_SECONDS`
- [x] Skip recordings whose prefix matches no profile (warn, keep running)

**Acceptance:** unit tests cover the three skip paths.

## T5 — ElevenLabs transcription with diarization
- [x] `POST /v1/speech-to-text` with `model_id`, `language_code`, `diarize`, `num_speakers`,
      `diarization_threshold`, `infer_speaker_names`, `tag_audio_events`
- [x] Threshold only sent when `num_speakers` is unset (API rule)
- [x] Retry with backoff on 429/5xx/network errors

**Acceptance:** unit tests assert the multipart fields and the error handling.

## T6 — Transcript rendering
- [x] Group words into speaker turns, `[hh:mm:ss]` timestamps, inferred names when available
- [x] Markdown header with source, duration, language, speakers, model, timestamp

**Acceptance:** unit tests cover the rendering (labels, timestamps, header).

## T7 — Gemini summarisation
- [x] Prompt + transcript as one user turn
- [x] Backends: `ai-studio` and `vertex`
- [x] Optional outbound proxy (`HTTPS_PROXY`)
- [x] Retry with backoff; readable errors for blocked/empty responses

**Acceptance:** unit tests cover the request body, both endpoints and the error paths.

## T8 — Outputs & state
- [x] Atomic writes (temp file + rename), directories created on demand
- [x] `.state/processed.json` bookkeeping
- [x] Skip a recording whose summary already exists (no re-billing)

**Acceptance:** unit tests cover the happy path, the write names and the skip paths.

## T9 — Watcher & CLI
- [x] chokidar watcher, stability gate, sequential queue, startup backfill
- [x] CLI: `daemon`, `process <path>`, `check`, `version`, `help`
- [x] Graceful shutdown on SIGINT/SIGTERM

**Acceptance:** `npm run process -- <file>` transcribes and summarises one recording.

## T10 — Deployment & docs
- [x] systemd user unit (`deploy/voicerecord-stt.service`) + install instructions
- [x] README with setup, configuration, profiles, troubleshooting (incl. the HK geo-block)
- [x] AGENTS.md with conventions, layout, secrets policy and workflow

**Acceptance:** the unit file installs and starts with `systemctl --user enable --now`.

## T11 — End-to-end validation
- [x] `charlie.m4a` (38:50) transcribed with diarization via ElevenLabs
- [x] Transcript written to `/tmp/charlie-stt/charlie.md`
- [x] Gemini summary written to `/tmp/charlie-summary/charlie.md` through the SOCKS5 proxy
      (the geo-block is bypassed; summary follows the profile prompt format)

## T12 — Git
- [x] `git init`, remote `origin` → `chihangc/voicerecord-stt`, branch `main`
- [x] Commit the project, push with the PAT from `.secret/github.secret`

## T13 — SOCKS5 / HTTP proxy for the Gemini calls
- [x] `src/proxy.ts`: parse `socks5://`, `socks5h://`, `http://`, `https://` proxy URLs
      (credentials supported, redacted in logs)
- [x] undici `Socks5ProxyAgent` (SOCKS5, remote DNS) and `ProxyAgent` (HTTP CONNECT) dispatchers
- [x] `GEMINI_PROXY` (fallback `HTTPS_PROXY`/`HTTP_PROXY`) and optional `ELEVENLABS_PROXY`
- [x] Fail fast on a malformed proxy URL at config load
- [x] `npm run probe` — one-word Gemini request to verify the tunnel
- [x] Tests: proxy parsing, dispatcher selection, and an end-to-end request through a local
      fake SOCKS5 server
- [x] SOCKS5 username/password authentication verified against the fake server, including a
      password containing `!` (raw and percent-encoded)
- [x] Live verification against the user's cloud SOCKS5 server (`socks5://…@52.32.22.8:1080`) —
      `npm run probe` returns "Gemini reachable: OK"

## T14 — Re-summarise without re-transcribing
- [x] `npm run summarize -- <transcript.md>` reuses an existing transcript and only calls Gemini
- [x] `--force` overwrites an existing summary
- [x] Tests cover both paths

## T15 — Gemini model fallback
- [x] `GEMINI_FALLBACK_MODELS`: models tried in order when the primary returns 503/404
      (observed live: `gemini-3.8-flash` returning "503 high demand")
- [x] Permanent errors (400 geo-block) are never masked by a fallback
- [x] `HttpError` from the retry layer is converted to `SummaryError` so the status survives
- [x] Tests cover the fallback and the no-fallback-on-400 paths
