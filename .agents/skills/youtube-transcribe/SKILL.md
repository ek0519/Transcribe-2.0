---
name: youtube-transcribe
description: Download a YouTube video's audio via yt-dlp + ffmpeg and transcribe it locally using the FastAPI REST API (Cohere Transcribe 2.0 BF16 on MLX). Use whenever the user shares a YouTube URL and asks to download/transcribe it to text.
---

# YouTube to Text Workflow (FastAPI REST API)

When the user shares a YouTube URL (e.g., `youtube.com/watch?v=...` or `youtu.be/...`):

1. **Fetch video metadata first** via REST API (`POST /api/v1/youtube/info`, or `yt-dlp --no-playlist --print "%(id)s\t%(title)s\t%(duration_string)s\t%(language)s" "<YOUTUBE_URL>"` if server is down) to detect title, duration, and spoken language.
   - Ensure the FastAPI server is running (`curl -sf http://127.0.0.1:8000/api/v1/health`). If not running, start `.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000` as a daemon (or fall back to `.venv/bin/python -m app.cli`).

2. **Ask for output format** (unless the user already specified it in their request) using `ask_question` with these 3 options:
   - `繁體中文` (Recommended)
   - `英文`
   - `繁體中文 + 英文 逐段翻譯`

3. **Submit and poll the REST API job** (`model="2b"`, `language=<SPOKEN_LANG>`). Skip `translate_to` (`null`) whenever the spoken language already matches the chosen output (`en` → `英文`, `zh` → `繁體中文`):
   ```bash
   # Submit job
   curl -s -X POST http://127.0.0.1:8000/api/v1/jobs/youtube \
     -H "Content-Type: application/json" \
     -d '{"url":"<YOUTUBE_URL>","model":"2b","language":"<SPOKEN_LANG>","traditional_chinese":true,"translate_to":null}'

   # Poll until status == "completed" or "failed"
   curl -s http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>
   ```

4. **Produce the requested output format** from `txt_path` and save the curated `.md` transcript under `/Users/ekman/Sites/transcribe-2.0/outputs/`:
   - **繁體中文**：若原音訊為中文，**免翻譯**（已由 `OpenCC` 轉為繁體），直接校正同音錯字、專有名詞並分段；若原音訊為英文或其他語言，再翻譯並分段整理為台灣繁體中文逐字稿。
   - **英文**：若原音訊為英文，**免翻譯**，直接校正專有名詞並分段整理；若原音訊為中文或其他語言，再翻譯並分段整理為英文逐字稿。
   - **繁體中文 + 英文 逐段翻譯**：依主題與自然段落切分，產出「英文原文」與「繁體中文譯文」逐段對照的雙語 `.md` 逐字稿。

5. **Respond concisely** with clickable `file:///` links (percent-encoded accurately) to the generated `.txt`, `.json`, and curated `.md` files under `/Users/ekman/Sites/transcribe-2.0/outputs/`.
