# AGENTS.md

Guidance for AI agents (and humans) working in this repository.

## What this project does

`voicerecord-stt` watches a Syncthing-synced folder for meeting recordings (`*.m4a`, Cantonese),
transcribes them with the ElevenLabs Scribe API **including speaker diarization**, and writes a
meeting summary produced by the Gemini API.

Data flow:

```
INPUT_DIR/<profile>-<date>.m4a
  → profile resolution (filename prefix before the first dash)
  → duration gate (> MIN_DURATION_SECONDS)
  → ElevenLabs Scribe (scribe_v3, language yue, diarize=true)
  → transcript markdown  → <profile>/output-dir-stt/<name>.md
  → prompt.txt + transcript → Gemini (gemini-3.8-flash)
  → summary markdown      → <profile>/output-dir-summary/<name>.md
```

## Commands

```bash
npm install
npm test                # vitest (unit tests, no network)
npm run typecheck       # tsc --noEmit
npm run build           # tsc → dist/
npm run dev -- daemon   # run the watcher from source
npm start               # run the watcher from dist/
npm run process -- <f>  # one-shot processing of a file or folder
npm run check           # print resolved config (secrets masked)
```

## Repository layout

| Path | Purpose |
|---|---|
| `src/index.ts` | CLI entry point (`daemon` / `process` / `check`) |
| `src/config.ts` | Env → typed `Config` |
| `src/env.ts` | Dependency-free `.env` loader |
| `src/secrets.ts` | Secret file reader + masking |
| `src/profile.ts` | Profile discovery, filename → profile key, output names |
| `src/media.ts` | `ffprobe` duration |
| `src/elevenlabs.ts` | Scribe client (diarization options) |
| `src/gemini.ts` | Gemini client (AI Studio + Vertex backends) |
| `src/transcript.ts` | Word list → speaker-labelled markdown transcript |
| `src/pipeline.ts` | transcribe → render → summarise → write |
| `src/watcher.ts` | chokidar watcher with a sequential processing queue |
| `src/state.ts` | `.state/processed.json` bookkeeping |
| `src/http.ts` | fetch wrapper with timeout, retry, optional proxy |
| `src/proxy.ts` | Proxy URL parsing + undici dispatchers (HTTP / SOCKS5) |
| `profiles/<name>/` | Per-profile prompt + output folders |
| `test/` | vitest unit tests |
| `deploy/` | systemd user unit |

## Conventions

- TypeScript, ESM, `strict` + `noUncheckedIndexedAccess`. Imports use explicit `.js` extensions.
- Node built-ins (`node:fs`, `node:path`, …) only — no default exports for new modules.
- Only two runtime dependencies: `chokidar` (watching) and `undici` (proxy support). Everything else
  is `fetch` + Node built-ins.
- Every new behaviour needs a unit test in `test/`. Network calls are injected via
  `fetchImpl` so tests never hit the internet.
- Logging goes through `src/logger.ts` (`log.info/warn/error`), never `console.log` in `src/`
  (the CLI may use `console.log` for user-facing output).

## Secrets policy

- Secrets live in `.secret/*.secret` (git-ignored) and are read through `src/secrets.ts`.
- Never log a secret; use `maskSecret()` if a secret must appear in output.
- Never commit `.env`, `.secret/`, `.test-recording/`, `input/`, `output/`, `.state/`.

## Adding a profile

1. `mkdir profiles/<name>`
2. `profiles/<name>/prompt.txt` — the summarisation prompt (the transcript is appended below it).
3. `profiles/<name>/output-dir-stt.txt` — absolute folder for transcripts.
4. `profiles/<name>/output-dir-summary.txt` — absolute folder for summaries.
5. Optionally `profiles/<name>/profile.json` for per-profile overrides.

A recording named `<name>-<anything>.m4a` is routed to that profile automatically.

## Workflow

This repository follows a spec-driven workflow (see `SPEC.md`):

1. Update `SPEC.md` when requirements change.
2. Update `TASKS.md` with the work items and their acceptance criteria.
3. Implement incrementally with tests (`npm test` must stay green).
4. Run `npm run typecheck` and `npm run build` before committing.
5. Commit small, focused changes; never commit secrets or generated output.

## Environment gotchas

- The Gemini AI Studio endpoint is **geo-blocked in Hong Kong** → `User location is not supported for
  the API use.` Use `GEMINI_PROXY=socks5://host:port` (SOCKS5 tunnel, remote DNS), or
  `GEMINI_API_MODE=vertex` (needs billing on GCP project `678608930295`), or `HTTPS_PROXY`.
- ElevenLabs Scribe models: `scribe_v3` (current), `scribe_v2`, `scribe_v1`; `multilingual_v2` is
  retired. Diarization requires `diarize=true`; `diarization_threshold` may only be sent when
  `num_speakers` is not set.
- The ElevenLabs key lacks the `models_read` scope, so `GET /v1/models` returns 403 — this is
  expected and harmless for transcription.
- `gemini-3.8-flash` intermittently returns `503 high demand`; `GEMINI_FALLBACK_MODELS` handles it.
