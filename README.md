**繁體中文** | [English](README.en.md)

# Transcribe 2.0 (MLX / Apple Silicon)

基於 **Apple Silicon MLX** 的本地即時語音辨識與雙語字幕系統，包含 **FastAPI 後端服務** 與 **Chrome Extension（即時分頁雙語字幕）**。

### 主要使用模型（Apple Silicon MLX 本地推論）

| 用途 | 模型 | 說明 |
| :--- | :--- | :--- |
| **語音辨識（高精準）** | [`mlx-community/cohere-transcribe-2.0-bf16`](https://huggingface.co/mlx-community/cohere-transcribe-2.0-bf16) | 2B 參數，預設用於批次轉錄、影音轉 `.srt` 與 OBS 純字幕模式 |
| **語音辨識（低延遲）** | [`mlx-community/cohere-transcribe-2.0-nano-bf16`](https://huggingface.co/mlx-community/cohere-transcribe-2.0-nano-bf16) | 輕量高速版，預設用於 Chrome 擴充功能與開啟翻譯時的即時字幕 |
| **即時雙語翻譯（預設）** | [`pfnet/plamo-3-translate-0.8b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-0.8b-MLX-4bit) | 0.8B 4-bit MLX 翻譯模型，預設用於低延遲多語系即時互譯 |
| **即時雙語翻譯（選用）** | [`pfnet/plamo-3-translate-2b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-2b-MLX-4bit) / [`8b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-8b-MLX-4bit) | 2B（平衡）／8B（高品質）4-bit MLX 翻譯模型，可於擴充功能、Web UI、REST/MCP 切換 |
| **語音切段（VAD）** | `Silero VAD` | 語音活動偵測，負責即時收音斷句與 `.srt` 時間軸切分 |

> [!TIP]
> **不會用 GitHub？直接複製下面這段給你的 AI 助手（如 Antigravity、Cursor、Claude Code）即可自動安裝：**
> ```text
> 請幫我把 https://github.com/ek0519/Transcribe-2.0.git clone 到桌面 (~/Desktop/Transcribe-2.0)，依照 README 完成所有後端與 Chrome 擴充功能的安裝（檢查 Homebrew、安裝 yt-dlp/ffmpeg/uv/pnpm、執行 uv sync、並在 chrome-extension 執行 pnpm install && pnpm build），接著啟動後端 `uv run fastapi run app/main.py`，並一步步引導我在 Chrome 載入 ~/Desktop/Transcribe-2.0/chrome-extension/dist/chrome-mv3。
> ```

---

## 1. 後端架設（Mac / Apple Silicon）

### 環境安裝與啟動

```bash
# 0. 若尚未安裝 Homebrew，先執行：
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# 1. 安裝系統工具
brew install yt-dlp ffmpeg uv pnpm

# 2. 安裝 Python 依賴（若預設 PyPI 較慢可加 --default-index https://mirrors.aliyun.com/pypi/simple/）
uv sync

# 3. 啟動後端服務（預設於 127.0.0.1:8000）
uv run fastapi run app/main.py
```

啟動後可確認健康狀態與 API 文件（`http://127.0.0.1:8000/docs`）：

![Scalar API Reference](docs/images/scalar-docs.png)

### 後端處理流程

```mermaid
flowchart TD
    subgraph Inputs["輸入來源（Clients & Transports）"]
        EXT["Chrome Extension / Web UI\nWebSocket 16kHz PCM"]
        OBS["OBS Studio 推流\nUDP mpegts :9001"]
        API["REST API / FastMCP / CLI\nYouTube 網址・影音檔上傳"]
    end

    subgraph Prep["音訊前處理與排程（FastAPI）"]
        WS["WS /api/v1/ws/transcribe\nSilero VAD / RMS 即時切段"]
        OBS_FF["OBS Stream Receiver\nffmpeg 解碼 16kHz PCM"]
        JOB["JobService 背景佇列\nyt-dlp 下載 / ffmpeg 轉 16kHz WAV"]
    end

    subgraph MLX["Apple Silicon MLX 推論核心（GPU 互斥鎖）"]
        ASR["ModelService\nCohere Transcribe 2.0（Nano / 2B）"]
        TR["TranslationService（選用）\nPLaMo 3 Translate 0.8B 4-bit"]
    end

    subgraph Out["後處理與輸出（TranscriptService）"]
        CC["OpenCC s2tw 繁體轉換\n標點斷句與時間軸對齊"]
        LIVE["即時字幕推送\nChrome 懸浮 / 側邊欄 / OBS /obs"]
        FILES["檔案輸出 outputs/\n.txt・.json・.srt"]
    end

    EXT --> WS
    OBS --> OBS_FF --> WS
    API --> JOB

    WS --> ASR
    JOB --> ASR
    ASR --> CC
    CC -->|開啟翻譯| TR
    TR --> LIVE
    CC -->|純 ASR 即時字幕| LIVE
    CC -->|批次／SRT 任務| FILES
```

---

## 2. Chrome Extension（即時分頁字幕 + 雙語翻譯）

### 建置擴充功能

```bash
cd chrome-extension
pnpm install
pnpm build
```

### 載入到 Chrome

1. 打開 Chrome `chrome://extensions`，開啟右上角 **開發人員模式**。
2. 點擊 **載入未封裝項目**，選擇專案內的 `chrome-extension/dist/chrome-mv3`。

### 使用方式

1. 切換到 **YouTube / Twitch / Google Meet** 等影片或會議分頁。
2. 點擊瀏覽器右上角 **Transcribe 2.0** 圖示完成分頁授權並開啟右側 **Side Panel**。
3. 頂部 **`🇹🇼 | 🇺🇸 | 🇯🇵`** 可切換介面語系（並自動設為預設翻譯目標），可依需求調整來源語言、ASR 模型（`Nano` / `2B`）與 **VAD 斷句秒數**。
4. 點擊 **Start Tab Transcription**，即可在畫面上看到即時雙語字幕（支援往上滾動回看歷史句子）。

![Chrome 擴充功能 Side Panel](docs/images/extension-sidepanel.png)

### 實際效果展示

**網頁懸浮雙語字幕（左右分欄＋片段／整篇複製）**

![網頁懸浮雙語字幕](docs/images/demo-overlay-subtitles.jpg)

**側邊欄即時字幕模式（關閉網頁懸浮時自動移至側邊欄）**

![側邊欄即時字幕模式](docs/images/demo-sidepanel-subtitles.jpg)

---

## 3. OBS Studio 串接（直播即時字幕）

若需由區網或本機 OBS 連線，請以 `0.0.0.0` 啟動後端（`.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000`）：

1. **加入透明字幕圖層（瀏覽器來源）**：
   - URL 填入 `http://127.0.0.1:8000/obs`（支援 `?size=34&color=ffffff&bg=0.55&lines=2&align=bottom`，跨機改填 Mac 區網 IP）。
   - 尺寸設為 `1920 × 260`，放在畫面底部並確保圖層在攝影機／螢幕來源**上方**。
2. **設定 OBS 音訊推流（設定 → 輸出 → 進階 → 錄製）**：
   - 類型選 **自訂輸出（FFmpeg）** → **輸出至 URL**：`udp://127.0.0.1:9001`，容器格式：`mpegts`，音訊編碼器：`mp2`（或 `aac`）。
3. **加入控制面板（選用 Dock）**：
   - 在 OBS「停靠視窗 → 自訂瀏覽器停靠視窗」加入 `http://127.0.0.1:8000/subtitles`（純 ASR 預設使用 `2b`，開啟翻譯 Switch 自動切為 `nano`）。
4. **開始使用**：在 `/subtitles` 點擊 **「接收 OBS 串流」**，再到 OBS 按 **「開始錄製」**（直播時同步按 **「開始串流」**）即可。

---

## 4. 影音檔案轉 `.srt` 字幕檔（單一語言＋時間軸）

透過 `POST /api/v1/jobs/upload/srt`（與 MCP 工具 `transcribe_file_srt`）上傳 `.mp4`、`.mov`、`.mkv`、`.mp3`、`.m4a`、`.wav` 等影音檔案，後端會自動先透過 `ffmpeg` 轉為 16kHz 單聲道 WAV 音檔，再以指定單一語言進行 VAD 切段與辨識，產出含時間軸的 `.srt` 字幕檔：

```bash
# 上傳 MP4 / 音檔提交單語 SRT 轉錄任務（可調 vad_merge_gap_s / vad_max_chunk_s / max_chars）
curl -X POST http://127.0.0.1:8000/api/v1/jobs/upload/srt \
  -F "file=@./video.mp4" \
  -F "language=zh" \
  -F "model=2b"

# 查詢進度與下載 .srt（或直接至 outputs/ 讀取）
curl http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>
curl -O "http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>/download?format=srt"
```

---

## 5. Agent Skills（`.agents/skills/`）

本專案內建兩份 AI Agent 專用的 Skills，可直接以斜線指令呼叫或由 AI 助手自動觸發：

| Skill | 路徑 | 用途 |
| :--- | :--- | :--- |
| **`/youtube-transcribe`** | [.agents/skills/youtube-transcribe/SKILL.md](.agents/skills/youtube-transcribe/SKILL.md) | 貼上 YouTube 網址後，自動呼叫本機 REST API 轉錄並整理為分段校對的 `.md` 逐字稿（可選繁體中文、英文或雙語逐段對照）。 |
| **`/media-srt`** | [.agents/skills/media-srt/SKILL.md](.agents/skills/media-srt/SKILL.md) | 支援本機影音檔（`.mp4` / `.mov` / `.mp3` 等）或 YouTube 網址，呼叫 `/api/v1/jobs/upload/srt` 產出單語 `.srt`，並逐段校對另存 `.cleaned.srt`（嚴格保留所有時間軸、去除口語語助詞、數字轉阿拉伯數字與專有名詞修正）。 |

---

## 專案結構

```text
transcribe-2.0/
├── .agents/skills/          # AI Agent Skills (youtube-transcribe / media-srt)
├── app/                     # FastAPI 後端服務 (routers / services / mcp / static)
├── chrome-extension/        # Chrome MV3 擴充功能 (Side Panel + 即時字幕)
│   └── dist/chrome-mv3/     # 建置產物（供 Chrome 載入未封裝項目）
├── tests/                   # 後端 pytest 自動化測試
├── docs/
│   ├── DEVELOPMENT.md       # 開發者文件（架構、API、WebSocket、MCP、測試）
│   └── images/              # README 截圖
└── pyproject.toml           # Python 依賴設定 (uv sync)
```

> **開發者請看**：完整架構、WebSocket 協定、MCP 與單元測試說明請見 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

---

> [!IMPORTANT]
> ### 「我想守住這個國家」
> — **沈伯洋**
