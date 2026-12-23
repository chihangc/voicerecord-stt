# SPEC — voicerecord-stt

## 1. Objective

Watch a Syncthing-synced folder that receives meeting voice recordings (`.m4a`, Cantonese / Hong Kong),
transcribe each **new** recording longer than 10 minutes with the ElevenLabs API (speaker diarization on),
and summarise the transcript with the Gemini API using a per-profile prompt.

**Outputs per recording** (file `charlie-20261215.m4a`):

| Output | Folder (from profile) | File name |
|---|---|---|
| Transcript (markdown, speaker labelled) | `output-dir-stt.txt` | `charlie-20261215.md` |
| Meeting summary (markdown) | `output-dir-summary.txt` | `charlie-20261215.md` |

Success = a recording dropped into the watched folder ends up as a diarized transcript + summary in the
profile folders, without human intervention, and without reprocessing anything twice.

## 2. Commands

```bash
npm install                 # install deps
npm test                    # unit tests (vitest)
npm run typecheck           # tsc --noEmit
npm run build               # compile to dist/
npm run dev -- daemon       # run watcher from source (tsx)
npm start                   # run watcher from dist/ (after build)
npm run process -- <path>   # one-shot: process a single file or a directory
```

The systemd user unit lives at `deploy/voicerecord-stt.service` (see README for install steps).

## 3. Assumptions (confirmed with the user)

1. Profile = directory under `profiles/<name>/`. Matching = filename text before the first `-`
   (`charlie-20261215.m4a` → `charlie`; `charlie.m4a` → `charlie`), case-insensitive.
2. A profile provides exactly three files: `prompt.txt`, `output-dir-stt.txt`, `output-dir-summary.txt`.
   Optional `profile.json` may override model / language / thresholds.
3. Output file name = incoming file name with the audio extension removed (`charlie-20261215.md`).
4. Threshold: strictly longer than 600 s (`duration > 600`). Measured with `ffprobe`.
5. Watcher: backfill existing files on startup, skip files whose summary already exists.
6. Secret material stays in `.secret/` (git-ignored); runtime knobs live in `.env` (git-ignored),
   documented in `.env.example`.
7. ElevenLabs model: newest available model that supports diarization (`scribe_v3` today).
8. Language default: Cantonese (`yue`), overridable via env.
9. Gemini model: `gemini-3.8-flash`, overridable via env.
10. GitHub remote `chihangc/voicerecord-stt`, branch `main`, pushed with the PAT from `.secret/github.secret`.

## 4. Functional requirements

### F1 — Configuration
- Env file `.env` in the project root is loaded at startup (real environment wins over `.env`).
- Required: `INPUT_DIR`. Everything else has a documented default.
- Secrets: `ELEVENLABS_API_KEY_FILE` (default `.secret/elevenlabs.secret`), `GEMINI_API_KEY_FILE`
  (default `.secret/gemini.secret`). Secret files hold either the raw key or `KEY=<value>`.

### F2 — Profile resolution
- `profiles/<name>/` discovery, case-insensitive; optional `profile.json`
  (`{ "sttModel", "languageCode", "minDurationSeconds", "summaryModel", ... }`).
- Unknown prefix → file is skipped with a warning (no error, watcher keeps running).

### F3 — Duration gate
- `ffprobe` reports duration; `duration <= 600` → skipped (not an error).

### F4 — Stability gate
- A file is only processed when its size has been unchanged for `STABLE_SECONDS` (default 10 s),
  so half-synced files are never read.

### F5 — Transcription (ElevenLabs Scribe)
- `POST /v1/speech-to-text` (multipart), `model_id` from env (`scribe_v3`).
- `language_code=yue` (default), `diarize=true`, `num_speakers` optional,
  `diarization_threshold` optional, `infer_speaker_names=true`, `tag_audio_events=true`.
- Response contains word-level timestamps + `speaker_id`; `speaker_names` maps ids to inferred names.
- Retries: exponential backoff on 429/5xx/network errors (max `STT_MAX_RETRIES`, default 3).

### F6 — Transcript rendering
- Markdown, grouped by speaker turn, `[hh:mm:ss]` timestamps, speaker label
  (`**Chihang**:` when a name was inferred, else `**Speaker 1**:`).
- Header block: source file, audio duration, detected language, generated-at, speaker count.

### F7 — Summarisation (Gemini)
- Request body = `prompt.txt` content + blank line + rendered transcript (transcript appended below the prompt).
- Model `gemini-3.8-flash` (env). Backend `ai-studio` (default) or `vertex`.
- Model fallback: when the primary model returns 503/404 the models in `GEMINI_FALLBACK_MODELS`
  are tried in order; permanent errors (e.g. 400 geo-block) are never masked by a fallback.
- Retries with backoff on 429/5xx.

### F8 — Writing outputs
- Transcript → `<stt dir>/<base>.md`, summary → `<summary dir>/<base>.md`.
- Directories created on demand.
- Written atomically (temp file + rename) so a crash never leaves a half-written summary.
- If the summary file already exists → the recording is skipped entirely (idempotent, no re-billing).

### F9 — Watcher
- `chokidar` on `INPUT_DIR`; on `add` (and on startup scan) → stability gate → profile → duration →
  dedupe → pipeline. Only `AUDIO_EXTENSIONS` (default `m4a,mp3,wav,m4a,mov,webm`) are considered.

### F10 — State & observability
- `.state/processed.json` records processed files (path, size, mtime, outputs) — git-ignored.
- Structured log lines to stdout at `LOG_LEVEL` (default `info`).

## 5. Non-functional requirements

- Node ≥ 20.11, TypeScript strict, ESM.
- No secret ever written to logs or committed (secrets are masked in error output).
- Unit tests cover: env parsing, profile matching, duration gate, transcript rendering,
  output naming/atomic write, Gemini request shape, retry behaviour (with mocked fetch).

## 6. Out of scope (v1)

- Web UI, database, multi-user auth, uploading results to Google Drive, speaker-name correction UI.
  (Speaker names are inferred by ElevenLabs; manual renaming is a follow-up edit of the transcript file.)

## 7. Known environment issue

- The Gemini API key belongs to GCP project `678608930295`; the host is in Hong Kong, so
  `generativelanguage.googleapis.com` answers `User location is not supported for the API use.`
  Vertex AI (`aiplatform.googleapis.com`) works from HK **once billing is enabled** on that project.
  Both backends are implemented and selected with `GEMINI_API_MODE`; `GEMINI_PROXY` (HTTP proxy or
  SOCKS5 tunnel, e.g. `socks5://user:pass@host:1080`) is honoured for the Gemini calls.

## 8. Acceptance criteria

1. `npm test` and `npm run typecheck` pass.
2. Dropping `charlie-20261215.m4a` (>10 min, prefix matches a profile) into `INPUT_DIR` produces
   `charlie-20261215.md` in the transcript folder and `charlie-20261215.md` in the summary folder.
3. A recording ≤ 10 min produces no output.
4. A recording whose prefix matches no profile is skipped with a warning.
5. Re-running the daemon does not reprocess a recording whose summary already exists.
6. The transcript contains speaker labels and timestamps.
7. `git status` is clean after `git add -A` except for ignored files (`node_modules`, `.secret`, `.env`).
