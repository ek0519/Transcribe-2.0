# AGENTS.md

## Project Overview

Local Apple Silicon (MLX) speech-to-text, real-time transcription, and translation service powered by `mlx-audio` (`CohereLabs/cohere-transcribe-2.0`), `mlx-lm` (`pfnet/plamo-3-translate-0.8b-MLX-4bit`), `yt-dlp`, `ffmpeg`, `OpenCC`, FastAPI, and FastMCP.

## Directory Structure

- `app/main.py` — FastAPI entrypoint, `lifespan` wiring shared service singletons on `app.state`, `CORSMiddleware`, Scalar API docs at `/docs`, and mounting FastMCP at `/mcp`.
- `app/cli.py` — CLI entrypoint (`python -m app.cli`) reusing `app/services/`.
- `app/config.py` — Paths (`DOWNLOAD_DIR`, `OUTPUT_DIR`), `MODEL_ALIASES`, `CORS_ORIGINS`, and defaults (`DEFAULT_MODEL="2b"`, `DEFAULT_LANGUAGE="zh"`, `DEFAULT_TRANSLATE_MODEL`).
- `app/schemas.py` — Pydantic request/response schemas.
- `app/routers/` — RESTful and WebSocket endpoints (`jobs.py`, `meetings.py`, `system.py`, `ws.py`) under `/api/v1`.
- `app/mcp/` — FastMCP server and tool definitions (`server.py`, runnable standalone via `python -m app.mcp.server` or mounted at `/mcp`).
- `app/services/` — Shared core business logic:
  - `download_service.py` — `yt-dlp` metadata/audio extraction and `ffmpeg` 16kHz mono WAV normalization.
  - `model_service.py` — Single warm MLX ASR model cache with `threading.Lock` serializing Metal GPU inference.
  - `transcript_service.py` — `OpenCC("s2tw")` Traditional Chinese conversion and `.txt`/`.json`/`.srt` persistence.
  - `translation_service.py` — Lazy-loaded `PLaMo 3 Translate` MLX service with `threading.Lock`.
  - `job_service.py` — Async background job queue (`ThreadPoolExecutor`) and status tracking.
  - `meeting_service.py` / `meeting_summary_service.py` — Meeting audio ingestion, chunked recording persistence, `openai-agents` summarization, and on-disk editing (`PATCH /api/v1/meetings/{meeting_id}`).
- `frontend/` — TanStack Start (SPA mode, `spa: { enabled: true }`) + React + TypeScript web application using shadcn/ui with Base UI (`@base-ui/react`, `base-nova` style, no Radix UI), Tailwind CSS v4, `@milkdown/crepe` Markdown editor, and `zh-TW`/`en`/`ja` i18n across routes `/` (live mic transcription), `/meetings` (meeting recording, AI summary, Milkdown editor), `/subtitles` (OBS control panel), and `/obs` (transparent overlay).
- `chrome-extension/` — WXT + Preact + TypeScript Chrome MV3 extension capturing tab audio (`tabCapture` + Offscreen + `pcm-worklet.js`) and rendering live bilingual subtitles over `WS /api/v1/ws/transcribe`.
- `.agents/skills/youtube-transcribe/SKILL.md` — Workflow to run whenever the user shares a YouTube URL for text transcription.
- `.agents/skills/media-srt/SKILL.md` — Workflow to generate and proofread a single-language `.srt` subtitle file from a local media file or YouTube URL.
- `downloads/` — Cached 16kHz mono WAV files and uploaded media.
- `outputs/` — Generated `.txt`, `.json`, `.srt`, and curated `.md` transcripts.

## Architecture & Conventions

- **Layer separation**: Put all business logic in `app/services/`. Keep `app/routers/` strictly for RESTful/WebSocket HTTP interfaces, `app/mcp/` strictly for MCP tools, and `app/cli.py` for CLI—each transport reuses `app/services/` without duplicating logic.
- **REST API & MCP parity**: Whenever adding or updating a REST API feature in `app/routers/`, simultaneously add or update the corresponding MCP tool in `app/mcp/server.py` so both transports stay in sync.
- **README sync**: Whenever adding or updating any feature, setup/startup command, environment variable, or skill under `.agents/skills/`, check both `README.md` (Traditional Chinese) and `README.en.md` (English) and ensure they are completely updated (including feature descriptions, Mermaid architecture/processing flow diagrams, installation/startup steps, quick-install prompt, and REST/MCP tool lists).
- **Python runtime**: Always execute Python, `uvicorn`, and MCP commands through `.venv/bin/python` / `.venv/bin/uvicorn`.
- **Single-model GPU lock**: Keep all `mlx_audio.stt` and `mlx_lm` loading and inference inside `ModelService` and `TranslationService` (`app/services/`). Concurrent Metal GPU inference or duplicate 2B model loads will contend for unified memory.
- **Traditional Chinese default**: `cohere-transcribe-2.0` outputs Simplified Chinese when `language="zh"`. `TranscriptService` converts `zh*` transcripts with `OpenCC("s2tw")` unless `traditional_chinese=False` (`--simplified` in CLI).
- **Audio format & caching**: `DownloadService` normalizes audio to 16kHz mono WAV and reuses `downloads/<video_id>_<title>.wav` if present.
- **PyPI mirror**: When installing packages in this environment, prefer `--default-index https://mirrors.aliyun.com/pypi/simple/` if default PyPI is slow.

## Usage Instructions

1. **Start the FastAPI backend** (port `8000`):
   ```bash
   .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
   ```
   (Use `--host 0.0.0.0` if OBS or mobile devices on your LAN need access.)
2. **Start the TanStack Start SPA frontend** (port `3000`):
   ```bash
   cd frontend && pnpm dev
   ```
3. **Open the web app**: Visit `http://127.0.0.1:3000`:
   - `/` — Real-time microphone transcription & bilingual translation (`zh-TW` / `en` / `ja` UI switcher in header).
   - `/meetings` — Upload audio or record resilient 15s WAV chunks, generate AI meeting minutes, and edit `title`, `summary.md` (via `@milkdown/crepe` WYSIWYG editor), and `transcript.txt` with **5-second idle auto-save** + manual Save.
   - `/subtitles` — OBS Studio live stream receiver & bilingual subtitle control panel.
   - `/obs` — Chrome-free transparent subtitle overlay for OBS Browser Source.

## Development Instructions

- **Backend**:
  ```bash
  uv sync
  .venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
  .venv/bin/pytest -v
  ```
- **Frontend (`frontend/`)**:
  ```bash
  cd frontend
  pnpm install
  pnpm dev          # Vite dev server on http://127.0.0.1:3000
  pnpm typecheck    # tsc --noEmit
  pnpm vitest run   # Unit tests
  pnpm build        # Production SPA bundle
  ```
- **Adding UI components**: Use Base UI (`@base-ui/react`) via shadcn (`base-nova` style in `frontend/components.json`)—never add `@radix-ui/*` packages:
  ```bash
  cd frontend && pnpm dlx shadcn@latest add <component>
  ```
- **API proxy & CORS**: In development, `frontend/vite.config.ts` proxies `/api` (HTTP + WebSocket), `/mcp`, `/docs`, and `/openapi.json` to `http://127.0.0.1:8000`. For cross-origin or standalone deployments, configure backend `CORS_ORIGINS` (defaults to `["http://localhost:3000", "http://127.0.0.1:3000"]`) and frontend `VITE_API_BASE`.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
