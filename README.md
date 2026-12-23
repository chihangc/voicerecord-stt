# voicerecord-stt

Watches a Syncthing-synced folder for meeting recordings, transcribes them with **ElevenLabs Scribe**
(Cantonese, with **speaker diarization**), and produces a **meeting summary with Gemini**.

```
recordings/charlie-20261215.m4a
        │
        │  profile = filename before the first dash  →  profiles/charlie/
        ▼
ElevenLabs Scribe (scribe_v3, language=yue, diarize=true)
        │
        ├─► transcript  <profile>/output-dir-stt.txt/charlie-20261215.md
        │      [00:00:03] **Chihang**: ...
        │
        └─► prompt.txt + transcript ─► Gemini (gemini-3.8-flash)
               │
               └─► summary    <profile>/output-dir-summary.txt/charlie-20261215.md
```

## Requirements

- Node.js ≥ 20.11 (developed on Node 24)
- `ffmpeg` / `ffprobe` on `PATH` (duration probing)
- API keys:
  - ElevenLabs (`ELEVENLABS_API_KEY_FILE`, default `.secret/elevenlabs.secret`)
  - Gemini (`GEMINI_API_KEY_FILE`, default `.secret/gemini.secret`)

## Setup

```bash
npm install
cp .env.example .env      # then edit INPUT_DIR and the models
$EDITOR .env
```

`.env` and `.secret/` are git-ignored — never commit them.

Each secret file holds either the raw key or `KEY=<value>`:

```
# .secret/elevenlabs.secret
sk_...
```

## Configuration

All settings live in `.env` (see `.env.example` for the full list). The most important ones:

| Variable | Default | Meaning |
|---|---|---|
| `INPUT_DIR` | *(required)* | Folder watched for new recordings |
| `PROFILES_DIR` | `./profiles` | Folder with the profiles |
| `MIN_DURATION_SECONDS` | `600` | Only recordings **longer** than this are transcribed |
| `MAX_DURATION_SECONDS` | `10800` | Hard cap (cost guard) |
| `STABLE_SECONDS` | `10` | A file must keep the same size this long before it is read |
| `STT_MODEL` | `scribe_v3` | ElevenLabs model (diarization capable) |
| `STT_LANGUAGE_CODE` | `yue` | Cantonese; `auto` lets ElevenLabs detect it |
| `STT_DIARIZE` | `true` | Speaker diarization on/off |
| `STT_NUM_SPEAKERS` | *(empty)* | Max speakers (1–32); empty = automatic |
| `STT_INFER_SPEAKER_NAMES` | `true` | Let ElevenLabs infer speaker names from the conversation |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Summarisation model |
| `GEMINI_FALLBACK_MODELS` | *(empty)* | Models tried in order when the main one returns 503/404 (e.g. `gemini-3.5-flash-lite`) |
| `GEMINI_API_MODE` | `ai-studio` | `ai-studio` or `vertex` |
| `GEMINI_PROXY` | *(empty)* | Outbound proxy for Gemini: `socks5://`, `socks5h://`, `http://`, `https://` |
| `ELEVENLABS_PROXY` | *(empty)* | Optional proxy for the ElevenLabs calls |
| `HTTPS_PROXY` | *(empty)* | Fallback proxy when `GEMINI_PROXY` is not set |

## Profiles

A profile is a directory under `profiles/`:

```
profiles/charlie/
├── prompt.txt             # the LLM prompt; the transcript is appended below it
├── output-dir-stt.txt     # absolute folder for the transcript
├── output-dir-summary.txt # absolute folder for the summary
└── profile.json           # optional overrides
```

`profile.json` (optional):

```json
{
  "languageCode": "yue",
  "minDurationSeconds": 600,
  "sttModel": "scribe_v3",
  "geminiModel": "gemini-3.8-flash"
}
```

**How a recording finds its profile:** the file name before the first `-` is the profile key
(`charlie-20261215.m4a` → `charlie`, `charlie.m4a` → `charlie`), matched case-insensitively against
the directory names in `profiles/`. A recording without a matching profile is skipped with a warning.

**Output names:** the incoming file name without its audio extension — `charlie-20261215.m4a`
becomes `charlie-20261215.md` in both output folders.

## Running Gemini through a proxy

The Google AI Studio endpoint (`generativelanguage.googleapis.com`) is not reachable from Hong Kong.
A SOCKS5 server running in the cloud solves this without changing anything else:

```bash
# .env
GEMINI_PROXY=socks5://user:password@my-cloud-host:1080
```

Supported schemes: `socks5://`, `socks5h://` (alias — the target hostname is resolved by the
proxy, not locally), `http://` and `https://` (HTTP `CONNECT` proxy). Credentials in the URL are
supported for both SOCKS5 (`username`/`password` method) and HTTP proxies.

### Passwords with special characters

An exclamation mark (and any other special character) in the password works in all three places,
but quote it in the shell — an unquoted `!` triggers bash history expansion:

```bash
# interactive shell — single quotes are required
export GEMINI_PROXY='socks5://user:pa!ss@my-cloud-host:1080'

# .env file — no quoting needed, `!` is not special there
GEMINI_PROXY=socks5://user:pa!ss@my-cloud-host:1080

# systemd EnvironmentFile — no quoting needed either
```

Alternatively percent-encode the character (`!` → `%21`); both forms are decoded identically:

```bash
GEMINI_PROXY=socks5://user:pa%21ss@my-cloud-host:1080
```

Verify the tunnel before running the daemon:

```bash
npm run probe     # sends a one-word request to Gemini through the proxy
npm run check     # shows the configured proxies (credentials stripped)
```

Notes:

- The proxy host:port must be reachable from this machine and allow outbound TCP.
- Only the Gemini calls use the proxy by default; ElevenLabs stays direct unless
  `ELEVENLABS_PROXY` is set (uploading a 75 MB recording through a tunnel is slow).
- `GEMINI_API_MODE=vertex` still works through the proxy and additionally needs billing enabled on
  the GCP project.
- If the configured model is overloaded (`503 high demand`), the models listed in
  `GEMINI_FALLBACK_MODELS` are tried automatically — the pipeline does not fail because of a
  temporarily busy model.

## Usage

```bash
npm run dev -- daemon       # watch INPUT_DIR (source, via tsx)
npm start                   # watch INPUT_DIR (compiled, dist/)
npm run process -- <path>   # one-shot: a single recording or a folder of recordings
npm run summarize -- <md>   # summarise an existing transcript (no re-transcription)
npm run check               # print the resolved configuration (keys are masked)
npm run probe               # send a tiny Gemini request (checks proxy access)
npm test                    # unit tests
npm run typecheck           # tsc --noEmit
npm run build               # compile to dist/
```

The daemon backfills existing files on startup and skips any recording whose summary already exists,
so restarting is safe and never re-bills a recording.

To (re)generate a summary from a transcript that already exists — without paying for the
transcription again:

```bash
npm run summarize -- /path/to/transcript/charlie-20261215.md   # add -- --force to overwrite
```

## systemd (user service)

```bash
npm run build
cp deploy/voicerecord-stt.service ~/.config/systemd/user/
# edit WorkingDirectory/EnvironmentFile if the project lives elsewhere
systemctl --user daemon-reload
systemctl --user enable --now voicerecord-stt.service
journalctl --user -u voicerecord-stt -f
```

## Behaviour notes

- **Stability gate** — a file must keep the same size for `STABLE_SECONDS` before it is processed, so
  half-synced recordings are never transcribed.
- **Idempotency** — if `<summary folder>/<name>.md` exists, the recording is skipped.
- **Atomic writes** — outputs are written to a temp file and renamed, so a crash never leaves a
  truncated summary.
- **Retries** — 429/5xx/network errors are retried with exponential backoff (3 attempts by default).
- **State** — processed files are recorded in `.state/processed.json` (git-ignored).

## Troubleshooting

**Gemini: `User location is not supported for the API use.`**
The Google AI Studio endpoint (`generativelanguage.googleapis.com`) is not reachable from Hong Kong.
Two options:

1. `GEMINI_API_MODE=vertex` — use `aiplatform.googleapis.com` instead. It works from HK, but the
   GCP project needs **billing enabled** (`678608930295`) and the Vertex AI API enabled.
2. Set `HTTPS_PROXY=http://user:pass@host:port` to route the calls through a supported region.

**Nothing happens when a file appears**
Check `LOG_LEVEL=debug`, confirm `INPUT_DIR` is correct and that the file name prefix matches a
profile directory. Recordings of 10 minutes or less are skipped by design.

## Cost

ElevenLabs bills per transcribed minute (diarization and speaker-name inference are surcharged) and
Gemini bills per summarised token. `MAX_DURATION_SECONDS` guards against unexpectedly long files.
