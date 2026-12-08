# AGENTS.md

## Project Overview

Local Apple Silicon (MLX) speech-to-text transcription service and CLI powered by `mlx-audio` (`CohereLabs/cohere-transcribe-2.0`), `yt-dlp`, `ffmpeg`, `OpenCC`, and FastAPI.

## Directory Structure

- `app/main.py` — FastAPI entrypoint and `lifespan` wiring singleton services on `app.state`.
- `app/cli.py` — CLI entrypoint (`python -m app.cli`) sharing `app/services/`.
- `app/config.py` — Paths (`DOWNLOAD_DIR`, `OUTPUT_DIR`), `MODEL_ALIASES`, and defaults (`DEFAULT_MODEL="2b"`, `DEFAULT_LANGUAGE="zh"`).
- `app/schemas.py` — Pydantic request/response schemas.
- `app/routers/` — HTTP endpoints (`jobs.py`, `system.py`) under `/api/v1`.
- `app/services/` — Core business logic:
  - `download_service.py` — `yt-dlp` metadata/audio extraction and `ffmpeg` 16kHz mono WAV normalization.
  - `model_service.py` — Single warm MLX model cache with `threading.Lock` serializing Metal GPU inference.
  - `transcript_service.py` — `OpenCC("s2tw")` Traditional Chinese conversion and `.txt`/`.json` persistence.
  - `job_service.py` — Async background job queue (`ThreadPoolExecutor`) and status tracking.
- `.agents/skills/youtube-transcribe/SKILL.md` — Workflow to run whenever the user shares a YouTube URL for transcription.
- `downloads/` — Cached 16kHz mono WAV files and uploaded media.
- `outputs/` — Generated `.txt`, `.json`, and curated `.md` transcripts.

## Conventions & Gotchas

- **Python runtime**: Always execute Python and `uvicorn` through `.venv/bin/python` / `.venv/bin/uvicorn`.
- **Single-model GPU lock**: Keep all `mlx_audio.stt` model loading and `generate()` calls inside `ModelService` (`app/services/model_service.py`). Concurrent Metal GPU inference or duplicate 2B model loads will contend for unified memory.
- **Traditional Chinese default**: `cohere-transcribe-2.0` outputs Simplified Chinese when `language="zh"`. `TranscriptService` converts `zh*` transcripts with `OpenCC("s2tw")` unless `traditional_chinese=False` (`--simplified` in CLI).
- **Audio format & caching**: `DownloadService` normalizes audio to 16kHz mono WAV and reuses `downloads/<video_id>_<title>.wav` if present.
- **PyPI mirror**: When installing packages in this environment, prefer `--default-index https://mirrors.aliyun.com/pypi/simple/` if default PyPI is slow.
