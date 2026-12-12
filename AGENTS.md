# AGENTS.md

## Project Overview

Local Apple Silicon (MLX) speech-to-text, real-time transcription, and translation service powered by `mlx-audio` (`CohereLabs/cohere-transcribe-2.0`), `mlx-lm` (`pfnet/plamo-3-translate-0.8b-MLX-4bit`), `yt-dlp`, `ffmpeg`, `OpenCC`, FastAPI, and FastMCP.

## Directory Structure

- `app/main.py` — FastAPI entrypoint, `lifespan` wiring shared service singletons on `app.state`, serving `app/static/index.html` at `/`, and mounting FastMCP at `/mcp`.
- `app/cli.py` — CLI entrypoint (`python -m app.cli`) reusing `app/services/`.
- `app/config.py` — Paths (`DOWNLOAD_DIR`, `OUTPUT_DIR`), `MODEL_ALIASES`, and defaults (`DEFAULT_MODEL="2b"`, `DEFAULT_LANGUAGE="zh"`, `DEFAULT_TRANSLATE_MODEL`).
- `app/schemas.py` — Pydantic request/response schemas.
- `app/routers/` — RESTful and WebSocket endpoints (`jobs.py`, `system.py`, `ws.py`) under `/api/v1`.
- `app/mcp/` — FastMCP server and tool definitions (`server.py`, runnable standalone via `python -m app.mcp.server` or mounted at `/mcp`).
- `app/services/` — Shared core business logic:
  - `download_service.py` — `yt-dlp` metadata/audio extraction and `ffmpeg` 16kHz mono WAV normalization.
  - `model_service.py` — Single warm MLX ASR model cache with `threading.Lock` serializing Metal GPU inference.
  - `transcript_service.py` — `OpenCC("s2tw")` Traditional Chinese conversion and `.txt`/`.json`/`.srt` persistence.
  - `translation_service.py` — Lazy-loaded `PLaMo 3 Translate` MLX service with `threading.Lock`.
  - `job_service.py` — Async background job queue (`ThreadPoolExecutor`) and status tracking.
- `app/static/index.html` — Real-time microphone transcription & bilingual translation Web UI.
- `chrome-extension/` — WXT + Preact + TypeScript Chrome MV3 extension capturing tab audio (`tabCapture` + Offscreen + `pcm-worklet.js`) and rendering live bilingual subtitles over `WS /api/v1/ws/transcribe`.
- `.agents/skills/youtube-transcribe/SKILL.md` — Workflow to run whenever the user shares a YouTube URL for text transcription.
- `.agents/skills/media-srt/SKILL.md` — Workflow to generate and proofread a single-language `.srt` subtitle file from a local media file or YouTube URL.
- `downloads/` — Cached 16kHz mono WAV files and uploaded media.
- `outputs/` — Generated `.txt`, `.json`, `.srt`, and curated `.md` transcripts.

## Architecture & Conventions

- **Layer separation**: Put all business logic in `app/services/`. Keep `app/routers/` strictly for RESTful/WebSocket HTTP interfaces, `app/mcp/` strictly for MCP tools, and `app/cli.py` for CLI—each transport reuses `app/services/` without duplicating logic.
- **REST API & MCP parity**: Whenever adding or updating a REST API feature in `app/routers/`, simultaneously add or update the corresponding MCP tool in `app/mcp/server.py` so both transports stay in sync.
- **README sync**: Whenever adding a new feature or a new skill under `.agents/skills/`, add a brief introduction to both `README.md` (Traditional Chinese) and `README.en.md` (English).
- **Python runtime**: Always execute Python, `uvicorn`, and MCP commands through `.venv/bin/python` / `.venv/bin/uvicorn`.
- **Single-model GPU lock**: Keep all `mlx_audio.stt` and `mlx_lm` loading and inference inside `ModelService` and `TranslationService` (`app/services/`). Concurrent Metal GPU inference or duplicate 2B model loads will contend for unified memory.
- **Traditional Chinese default**: `cohere-transcribe-2.0` outputs Simplified Chinese when `language="zh"`. `TranscriptService` converts `zh*` transcripts with `OpenCC("s2tw")` unless `traditional_chinese=False` (`--simplified` in CLI).
- **Audio format & caching**: `DownloadService` normalizes audio to 16kHz mono WAV and reuses `downloads/<video_id>_<title>.wav` if present.
- **PyPI mirror**: When installing packages in this environment, prefer `--default-index https://mirrors.aliyun.com/pypi/simple/` if default PyPI is slow.
