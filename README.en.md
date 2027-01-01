[繁體中文](README.md) | **English**

# Transcribe 2.0 (MLX / Apple Silicon)

Local real-time speech-to-text and bilingual subtitle system for **Apple Silicon (MLX)**, featuring a **FastAPI backend**, a **TanStack Start SPA web app (Base UI + Milkdown)**, and a **Chrome Extension (Side Panel + live tab subtitles)**.

### Core Models (Local Apple Silicon MLX Inference)

| Role | Model | Usage |
| :--- | :--- | :--- |
| **ASR (High Accuracy)** | [`mlx-community/cohere-transcribe-2.0-bf16`](https://huggingface.co/mlx-community/cohere-transcribe-2.0-bf16) | 2B model; default for batch transcription, media-to-`.srt`, and OBS ASR-only mode |
| **ASR (Low Latency)** | [`mlx-community/cohere-transcribe-2.0-nano-bf16`](https://huggingface.co/mlx-community/cohere-transcribe-2.0-nano-bf16) | Fast lightweight model; default for Chrome Extension and live subtitles with translation |
| **ASR (Ultra-Light CPU)** | [`TelegramMessenger/TinyASR`](https://github.com/dkaraush/tinyasr) (via `tinyasr-kit`) | INT4 Zipformer (~35 MB/lang, CPU-only, auto-downloaded on first use); selectable as `tinyasr` |
| **Real-Time Translation (Default)** | [`pfnet/plamo-3-translate-0.8b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-0.8b-MLX-4bit) | 0.8B 4-bit MLX translation model; default for low-latency bilingual subtitles |
| **Real-Time Translation (Optional)** | [`pfnet/plamo-3-translate-2b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-2b-MLX-4bit) / [`8b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-8b-MLX-4bit) | 2B (balanced) / 8B (high quality) 4-bit MLX models, selectable in Extension, Web UI, REST & MCP |
| **Voice Activity Detection** | `Silero VAD` | Speech endpointing for real-time streaming and `.srt` timestamp segmentation |

### Recommended Models by Scenario

| Scenario | Recommended ASR | Translation / Proofreading | Why (Based on Benchmarks) |
| :--- | :--- | :--- | :--- |
| **Clean studio / interviews / tech talks to `.srt`** | `tinyasr` | Optional `.env` LLM proofreading (`.cleaned.srt`) | Only ~35 MB, CPU-only at **74×–108× realtime**, median timestamp error **< 0.5s**; matches or beats `2b` on clean EN/zh-TW audio, and LLM proofreading fixes proper-noun homophones |
| **Live room audio / reverb / sermons / meetings** | `2b` | Recommended `.env` LLM proofreading / meeting summary | Far stronger noise robustness and completeness than `tinyasr` (46-min live sermon kept **78.4%** content after LLM proofreading vs 50.8% for `tinyasr`), preventing dropped text from hallucinations |
| **Chrome Extension / OBS live bilingual subtitles** | `nano` | `plamo-3-translate-0.8b-MLX-4bit` | Default low-latency pairing; `0.8b` translates ~3× faster than `2b` and ~8.5× faster than `8b`, ideal for streaming |
| **Live subtitles (ASR-only, no translation)** | `2b` (or `tinyasr`) | None | `2b` offers consistent accuracy; pick `tinyasr` to avoid GPU usage and minimize unified memory footprint |
| **Long videos to polished articles** | `tinyasr` or `2b` (by audio quality) | With LLM: direct translate & polish<br>Fully offline: `plamo-3-translate-2b` (balanced) or `8b` (best quality) | An OpenAI-compatible LLM translates & fixes ASR proper nouns fastest; offline, `2b` gives the best speed/quality balance |

> [!TIP]
> **New to GitHub? Copy & paste this prompt to your AI coding assistant (e.g. Antigravity, Cursor, Claude Code):**
> ```text
> Please clone https://github.com/ek0519/Transcribe-2.0.git into ~/Desktop/Transcribe-2.0, install all backend, frontend, and Chrome extension dependencies (Homebrew, yt-dlp, ffmpeg, uv, pnpm, uv sync, and pnpm install && pnpm build inside both frontend and chrome-extension), start the backend with `.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000` and the frontend with `cd frontend && pnpm dev` (http://127.0.0.1:3000), and guide me step-by-step to load ~/Desktop/Transcribe-2.0/chrome-extension/dist/chrome-mv3 into Chrome.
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

# 3. (Optional) Create .env for OpenAI-compatible LLM (meeting summaries & auto SRT proofreading; skipped if unconfigured)
cp .env.example .env

# 4. Start the backend server (default: http://127.0.0.1:8000)
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000

# 5. In another terminal, start the frontend SPA (default: http://127.0.0.1:3000)
cd frontend
pnpm install
pnpm dev
```

### `.env` Configuration (Optional — Meeting Summaries & Auto SRT Proofreading)

```dotenv
MEETING_LLM_BASE_URL=https://api.openai.com/v1   # Any OpenAI-compatible endpoint (Ollama, LM Studio, CLIProxyAPI)
MEETING_LLM_API_KEY=                             # API key (leave empty for local no-auth proxies)
MEETING_LLM_MODEL=gpt-6.1-terra                  # Default LLM model name
# CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

> [!TIP]
> **Using subscription models instead of pay-as-you-go APIs?** Check out **[CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)** to expose your existing AI subscriptions (Claude, ChatGPT, Gemini, etc.) as a local OpenAI-compatible API (e.g. `MEETING_LLM_BASE_URL=http://127.0.0.1:8317/v1`). Without `.env` configured, ASR, live bilingual subtitles, and raw `.srt` generation all work out of the box—LLM SRT proofreading is simply skipped.

Once running:
* **Web App (Live Mic / Meetings / OBS Control)**: `http://127.0.0.1:3000` (with `zh-TW` / `en` / `ja` UI language switcher)
* **Scalar API Reference**: `http://127.0.0.1:8000/docs`

![Scalar API Reference](docs/images/scalar-docs.png)

### Backend Processing Flow

```mermaid
flowchart TD
    subgraph Inputs["Inputs (Clients & Transports)"]
        EXT["Chrome Extension / Web UI\nWebSocket 16kHz PCM"]
        OBS["OBS Studio Stream\nUDP mpegts :9001"]
        API["REST API / FastMCP / CLI\nYouTube URL & Media Uploads"]
        MTG_IN["Meetings Web UI /meetings\nAudio Upload · 15s WAV Chunks (IndexedDB)"]
    end

    subgraph Prep["Audio Prep & Scheduling (FastAPI)"]
        WS["WS /api/v1/ws/transcribe\nSilero VAD / RMS Segmentation"]
        OBS_FF["OBS Stream Receiver\nffmpeg Decode to 16kHz PCM"]
        JOB["JobService Queue\nyt-dlp / ffmpeg to 16kHz WAV"]
        MTG_SVC["MeetingService\nUUID Disk Persistence · ffmpeg Merge · Restart Recovery"]
    end

    subgraph MLX["Apple Silicon MLX Engine (Single GPU Lock)"]
        ASR["ModelService\nCohere Transcribe 2.0 (Nano / 2B)"]
        TR["TranslationService (Optional)\nPLaMo 3 Translate 0.8B / 2B / 8B"]
    end

    subgraph Out["Post-Processing, AI Summary & Outputs"]
        CC["TranscriptService\nOpenCC s2tw · Punctuation & Timestamps"]
        SUM["MeetingSummaryService\nopenai-agents + Prompt File · Map-Reduce"]
        LIVE["Live Subtitle Push\nChrome Overlay / Side Panel / OBS /obs"]
        FILES["Saved Files in outputs/\n.txt · .json · .srt"]
        MTG_OUT["Meeting Workspace outputs/meetings/\nmeta.json · transcript.txt · summary.md\nMilkdown Edit + 5s Auto-Save (PATCH)"]
    end

    EXT --> WS
    OBS --> OBS_FF --> WS
    API --> JOB
    MTG_IN --> MTG_SVC

    WS --> ASR
    JOB --> ASR
    MTG_SVC --> ASR
    ASR --> CC
    CC -->|Translation Enabled| TR
    TR --> LIVE
    CC -->|ASR-Only Live| LIVE
    CC -->|Batch / SRT Jobs| FILES
    CC -->|Meeting Transcript| SUM
    SUM --> MTG_OUT
    MTG_OUT -->|Re-summarize without ASR| SUM
```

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
   - URL: `http://127.0.0.1:3000/obs` (optional query params: `?size=34&color=ffffff&bg=0.55&lines=2&align=bottom`, or use your Mac LAN IP).
   - Size: `1920 × 260`, placed at the bottom of your scene **above** your camera/screen sources.
2. **Stream OBS Audio to Backend (`Settings → Output → Advanced → Recording`)**:
   - Type: **Custom Output (FFmpeg)** → **Output to URL**: `udp://127.0.0.1:9001`, Container: `mpegts`, Audio Encoder: `mp2` (or `aac`).
3. **Control Panel (Optional Dock)**:
   - Add a **Custom Browser Dock** pointing to `http://127.0.0.1:3000/subtitles` (ASR-only uses `2b`; toggling Translation ON switches to `nano`).
4. **Go Live**: Click **接收 OBS 串流** on `/subtitles`, then click **Start Recording** (and **Start Streaming** if live) in OBS.

---

## 4. Video/Audio File to `.srt` Subtitles (Single-Language + Timestamps)

Use `POST /api/v1/jobs/upload/srt` (or the `transcribe_file_srt` MCP tool) to upload `.mp4`, `.mov`, `.mkv`, `.mp3`, `.m4a`, or `.wav` files. The backend extracts 16kHz mono WAV via `ffmpeg`, runs VAD-segmented single-language MLX ASR, and outputs a timestamped `.srt` file:

- **Optional Automatic LLM Proofreading (`.cleaned.srt`)**: When an OpenAI-compatible LLM is configured in `.env` (non-empty `MEETING_LLM_API_KEY` or custom `MEETING_LLM_BASE_URL`), the backend automatically proofreads the generated `.srt` (removing oral fillers, converting numbers to Arabic numerals, and fixing proper nouns while strictly preserving every timestamp) and saves `.cleaned.srt` (downloadable via `?format=cleaned_srt`). **If unconfigured, proofreading is skipped automatically** (or pass `proofread=false` to skip explicitly).

```bash
# Upload an MP4 or audio file for single-language SRT generation
curl -X POST http://127.0.0.1:8000/api/v1/jobs/upload/srt \
  -F "file=@./video.mp4" \
  -F "language=zh" \
  -F "model=2b"

# Poll status and download raw .srt or proofread .cleaned.srt (also saved under outputs/)
curl http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>
curl -O "http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>/download?format=srt"
curl -O "http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>/download?format=cleaned_srt"
```

- **Transcript Article Proofreading (`POST /api/v1/transcripts/proofread` / MCP `proofread_transcript`)**: Reuses the same `.env` OpenAI-compatible endpoint to chunk and polish raw transcript text or a local file into structured Markdown with headings (pass `file_path` + `save_output=true` to write `<stem>.proofread.md`).

---

## 5. Meeting Recording & AI Summarization (`/meetings`)

Open `http://127.0.0.1:3000/meetings` to transcribe long meetings and generate structured 5-section Markdown meeting minutes powered by `openai-agents`, featuring a **Milkdown WYSIWYG editor** for post-generation summary editing, editable title & transcript, and **5-second idle auto-save** (with `.md` / `.txt` downloads and persistent meeting history):

- **Dual Ingestion Modes**:
  1. **Upload Audio**: Accepts iPhone `.m4a`, Android recordings, `.mp3`, `.wav`, `.mp4`, `.ogg`, `.webm`, etc. (`POST /api/v1/meetings/upload`).
  2. **Resilient Browser Microphone Recording**: Captures audio via `AudioWorklet` into standalone 15-second 16kHz mono WAV chunks, persists each chunk in browser `IndexedDB` before uploading (`POST /api/v1/meetings/chunks`), automatically retries up to 10 times with exponential backoff, and supports manual retry plus post-refresh resume recovery.
- **LLM Configuration** (copy `.env.example` to `.env`; shared by meeting summarization and optional SRT proofreading):
  - `MEETING_LLM_BASE_URL`: OpenAI-compatible API base URL (default: `https://api.openai.com/v1`).
  - `MEETING_LLM_API_KEY`: API key (optional; can be left empty for local proxies).
  - `MEETING_LLM_MODEL`: Default model (selectable per run in `/meetings`).
  - **Recommended: [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)** — expose your existing AI subscriptions (Claude, ChatGPT, Gemini, etc.) as a local OpenAI-compatible endpoint (e.g. `MEETING_LLM_BASE_URL=http://127.0.0.1:8317/v1`) to power meeting summaries and SRT proofreading without separate API billing.
- **Editable Prompt & Long-Transcript Map-Reduce**:
  - The system prompt checks `prompts/meeting_summary.md` at the project root first (gitignored for local customization) and falls back to the built-in `app/prompts/meeting_summary.md`; it is loaded dynamically on every summarization run without restarting the server.
  - Transcripts over 30,000 characters automatically use two-stage map-reduce summarization; existing meetings can also be re-summarized without re-running ASR.
- **REST API & FastMCP Tools**:
  - **REST**: `POST /api/v1/meetings/upload`, `POST /api/v1/meetings/chunks`, `GET /api/v1/meetings/llm-models`, `GET /api/v1/meetings`, `GET /api/v1/meetings/{meeting_id}`, `PATCH /api/v1/meetings/{meeting_id}`, `GET /api/v1/meetings/{meeting_id}/download?format=md|txt`, `POST /api/v1/meetings/{meeting_id}/summarize`, `DELETE /api/v1/meetings/{meeting_id}`.
  - **FastMCP**: `summarize_meeting_file`, `list_meetings`, `get_meeting`, `update_meeting`, `resummarize_meeting`.

---

## 6. Agent Skills (`.agents/skills/`)

This repository ships two reusable Agent Skills that can be invoked via slash commands or triggered automatically by AI coding assistants:

| Skill | Path | Purpose |
| :--- | :--- | :--- |
| **`/youtube-transcribe`** | [.agents/skills/youtube-transcribe/SKILL.md](.agents/skills/youtube-transcribe/SKILL.md) | Transcribes a YouTube URL via the local REST API and curates a structured `.md` transcript (Traditional Chinese, English, or bilingual). |
| **`/media-srt`** | [.agents/skills/media-srt/SKILL.md](.agents/skills/media-srt/SKILL.md) | Converts a local media file (`.mp4`, `.mov`, `.mp3`, etc.) or YouTube URL into a single-language `.srt` via `/api/v1/jobs/upload/srt` and produces a proofread `.cleaned.srt` (removes oral fillers, normalizes numbers to Arabic numerals, fixes proper nouns) while preserving every timestamp. |

---

## Project Structure

```text
transcribe-2.0/
├── .agents/skills/          # AI Agent Skills (youtube-transcribe / media-srt)
├── app/                     # FastAPI backend (routers / services / mcp)
├── frontend/                # TanStack Start SPA web app (Base UI + Milkdown + zh-TW/en/ja)
├── chrome-extension/        # Chrome MV3 extension (WXT + Preact + Side Panel)
│   └── dist/chrome-mv3/     # Unpacked extension build output
├── tests/                   # Backend pytest test suite
├── docs/
│   ├── DEVELOPMENT.md       # Developer guide (architecture, WebSocket, MCP, tests)
│   └── images/              # README screenshots
└── pyproject.toml           # Python dependencies (uv sync)
```

> **For Developers**: See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for architecture details, WebSocket protocol, MCP server setup, and tests.
