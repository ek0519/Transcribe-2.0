[繁體中文](README.md) | **English**

# Transcribe 2.0 (MLX / Apple Silicon)

Local real-time speech-to-text and bilingual subtitle system for **Apple Silicon (MLX)**, featuring a **FastAPI backend** and a **Chrome Extension (Side Panel + live tab subtitles)**.

> [!TIP]
> **New to GitHub? Copy & paste this prompt to your AI coding assistant (e.g. Antigravity, Cursor, Claude Code):**
> ```text
> Please clone https://github.com/ek0519/Transcribe-2.0.git into ~/Desktop/Transcribe-2.0, install all backend and Chrome extension dependencies (Homebrew, yt-dlp, ffmpeg, uv, pnpm, uv sync, and pnpm install && pnpm build inside chrome-extension), start the backend server with `uv run fastapi run app/main.py`, and guide me step-by-step to load ~/Desktop/Transcribe-2.0/chrome-extension/dist/chrome-mv3 into Chrome.
> ```

---

## 1. Backend Setup (Mac / Apple Silicon)

### Install & Start

```bash
# 0. Install Homebrew (if not installed)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# 1. Install system dependencies
brew install yt-dlp ffmpeg uv pnpm

# 2. Install Python dependencies
uv sync

# 3. Start the backend server (default: http://127.0.0.1:8000)
uv run fastapi run app/main.py
```

Once running, open the API reference at `http://127.0.0.1:8000/docs`:

![Scalar API Reference](docs/images/scalar-docs.png)

---

## 2. Chrome Extension (Live Tab Subtitles & Translation)

### Build Extension

```bash
cd chrome-extension
pnpm install
pnpm build
```

### Load in Chrome

1. Open `chrome://extensions` and enable **Developer mode** (top right).
2. Click **Load unpacked** and select `chrome-extension/dist/chrome-mv3`.

### Usage

1. Switch to a **YouTube / Twitch / Google Meet** tab.
2. Click the **Transcribe 2.0** icon in the toolbar to grant tab audio access and open the right-side **Side Panel**.
3. Use **`🇹🇼 | 🇺🇸 | 🇯🇵`** at the top to switch UI language (which also updates the default translation target), and adjust ASR model (`Nano` / `2B`) or **VAD segmentation** as needed.
4. Click **Start Tab Transcription** to display live bilingual subtitles with scrollable history.

![Chrome Extension Side Panel](docs/images/extension-sidepanel.png)

### Live Demos

**Floating Webpage Subtitles (Side-by-Side Layout & Segment/Full Copy)**

![Floating Webpage Subtitles](docs/images/demo-overlay-subtitles.jpg)

**Side Panel Subtitle View (When Webpage Overlay Is Hidden)**

![Side Panel Subtitle View](docs/images/demo-sidepanel-subtitles.jpg)

---

## 3. OBS Studio Integration (Live Streaming Subtitles)

Run the backend on `0.0.0.0:8000` (`.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000`) for local or LAN OBS access:

1. **Add Transparent Subtitle Overlay (`Browser` Source)**:
   - URL: `http://127.0.0.1:8000/obs` (optional query params: `?size=34&color=ffffff&bg=0.55&lines=2&align=bottom`, or use your Mac LAN IP).
   - Size: `1920 × 260`, placed at the bottom of your scene **above** your camera/screen sources.
2. **Stream OBS Audio to Backend (`Settings → Output → Advanced → Recording`)**:
   - Type: **Custom Output (FFmpeg)** → **Output to URL**: `udp://127.0.0.1:9001`, Container: `mpegts`, Audio Encoder: `mp2` (or `aac`).
3. **Control Panel (Optional Dock)**:
   - Add a **Custom Browser Dock** pointing to `http://127.0.0.1:8000/subtitles` (ASR-only uses `2b`; toggling Translation ON switches to `nano`).
4. **Go Live**: Click **接收 OBS 串流** on `/subtitles`, then click **Start Recording** (and **Start Streaming** if live) in OBS.

---

## 4. YouTube to `.srt` Subtitles (Single-Language + Timestamps)

Use `POST /api/v1/jobs/youtube/srt` (or the `transcribe_youtube_srt` MCP tool) to generate a single-language `.srt` file with VAD-segmented timestamps and punctuation-aware line splitting:

```bash
# Submit a single-language SRT job (tunable: vad_merge_gap_s, vad_max_chunk_s, max_chars)
curl -X POST http://127.0.0.1:8000/api/v1/jobs/youtube/srt \
  -H "Content-Type: application/json" \
  -d '{"url": "https://www.youtube.com/watch?v=...", "language": "zh", "model": "2b"}'

# Poll status and download the .srt (also saved under outputs/)
curl http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>
curl -O "http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>/download?format=srt"
```

---

## 5. Agent Skills (`.agents/skills/`)

This repository ships two reusable Agent Skills that can be invoked via slash commands or triggered automatically by AI coding assistants:

| Skill | Path | Purpose |
| :--- | :--- | :--- |
| **`/youtube-transcribe`** | [.agents/skills/youtube-transcribe/SKILL.md](.agents/skills/youtube-transcribe/SKILL.md) | Transcribes a YouTube URL via the local REST API and curates a structured `.md` transcript (Traditional Chinese, English, or bilingual). |
| **`/youtube-srt`** | [.agents/skills/youtube-srt/SKILL.md](.agents/skills/youtube-srt/SKILL.md) | Generates a single-language `.srt` via `/api/v1/jobs/youtube/srt` and produces a proofread `.cleaned.srt` (removes oral fillers, normalizes numbers to Arabic numerals, fixes proper nouns) while preserving every timestamp. |

---

## Project Structure

```text
transcribe-2.0/
├── .agents/skills/          # AI Agent Skills (youtube-transcribe / youtube-srt)
├── app/                     # FastAPI backend (routers / services / mcp / static)
├── chrome-extension/        # Chrome MV3 extension (WXT + Preact + Side Panel)
│   └── dist/chrome-mv3/     # Unpacked extension build output
├── tests/                   # Backend pytest test suite
├── docs/
│   ├── DEVELOPMENT.md       # Developer guide (architecture, WebSocket, MCP, tests)
│   └── images/              # README screenshots
└── pyproject.toml           # Python dependencies (uv sync)
```

> **For Developers**: See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for architecture details, WebSocket protocol, MCP server setup, and tests.
