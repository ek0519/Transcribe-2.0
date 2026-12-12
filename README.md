**English** | [繁體中文](README.zh-TW.md)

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

---

## Project Structure

```text
transcribe-2.0/
├── app/                     # FastAPI backend (routers / services / mcp)
├── chrome-extension/        # Chrome MV3 extension (WXT + Preact + Side Panel)
│   └── dist/chrome-mv3/     # Unpacked extension build output
├── docs/
│   ├── DEVELOPMENT.md       # Developer guide (architecture, WebSocket, MCP, tests)
│   └── images/              # README screenshots
└── pyproject.toml           # Python dependencies (uv sync)
```

> **For Developers**: See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for architecture details, WebSocket protocol, MCP server setup, and tests.
