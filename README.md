**繁體中文** | [English](README.en.md)

# Transcribe 2.0 (MLX / Apple Silicon)

基於 **Apple Silicon MLX** 的本地即時語音辨識與雙語字幕系統，包含 **FastAPI 後端服務**、**TanStack Start SPA 網頁應用（Base UI + Milkdown）** 與 **Chrome Extension（即時分頁雙語字幕）**。

### 主要使用模型（Apple Silicon MLX 本地推論）

| 用途 | 模型 | 說明 |
| :--- | :--- | :--- |
| **語音辨識（高精準）** | [`mlx-community/cohere-transcribe-2.0-bf16`](https://huggingface.co/mlx-community/cohere-transcribe-2.0-bf16) | 2B 參數，預設用於批次轉錄、影音轉 `.srt` 與 OBS 純字幕模式 |
| **語音辨識（低延遲）** | [`mlx-community/cohere-transcribe-2.0-nano-bf16`](https://huggingface.co/mlx-community/cohere-transcribe-2.0-nano-bf16) | 輕量高速版，預設用於 Chrome 擴充功能與開啟翻譯時的即時字幕 |
| **語音辨識（極輕量 CPU）** | [`TelegramMessenger/TinyASR`](https://github.com/dkaraush/tinyasr)（透過 `tinyasr-kit`） | INT4 Zipformer，單語模型僅 ~35 MB、免 GPU，可選 `tinyasr` 切換（首次使用自動下載） |
| **即時雙語翻譯（預設）** | [`pfnet/plamo-3-translate-0.8b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-0.8b-MLX-4bit) | 0.8B 4-bit MLX 翻譯模型，預設用於低延遲多語系即時互譯 |
| **即時雙語翻譯（選用）** | [`pfnet/plamo-3-translate-2b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-2b-MLX-4bit) / [`8b-MLX-4bit`](https://huggingface.co/pfnet/plamo-3-translate-8b-MLX-4bit) | 2B（平衡）／8B（高品質）4-bit MLX 翻譯模型，可於擴充功能、Web UI、REST/MCP 切換 |
| **語音切段（VAD）** | `Silero VAD` | 語音活動偵測，負責即時收音斷句與 `.srt` 時間軸切分 |

### 推薦場景與模型選擇

| 使用場景 | 推薦 ASR 模型 | 推薦翻譯／潤稿 | 選擇原因（依實測結果） |
| :--- | :--- | :--- | :--- |
| **乾淨棚錄／訪談／YouTube 技術演講轉 `.srt`** | `tinyasr` | 選用 `.env` LLM 自動潤稿（`.cleaned.srt`） | 僅 ~35 MB、純 CPU 速度達 **74×–108× 即時**，時間軸中位誤差 **< 0.5 秒**；英文與純中文辨識準確度皆不輸 `2b`，搭配 LLM 潤稿可再修掉專有名詞同音誤差 |
| **現場收音／空間殘響／講道／會議錄音** | `2b` | 建議搭配 `.env` LLM 潤稿／會議摘要 | 抗噪與語意完整性明顯優於 `tinyasr`（46 分鐘現場講道實測潤稿後保留 **78.4%** 內容 vs `tinyasr` 僅 50.8%），避免雜訊與幻覺導致掉字 |
| **Chrome 擴充功能／OBS 即時雙語字幕** | `nano` | `plamo-3-translate-0.8b-MLX-4bit` | 預設低延遲組合；`0.8b` 翻譯吞吐較 `2b` 快 ~3 倍、較 `8b` 快 ~8.5 倍，最適合即時串流 |
| **即時字幕（純 ASR，不翻譯）** | `2b`（或 `tinyasr`） | 無 | `2b` 準確度穩定；若想節省 Apple Silicon 統一記憶體／免佔 GPU 可改選 `tinyasr` |
| **長影片離線轉繁體中文文章** | 視音質選 `tinyasr` 或 `2b` | 有 LLM：直接潤稿翻譯<br>全離線：`plamo-3-translate-2b`（平衡）或 `8b`（高品質） | 若有設定 OpenAI 相容端點，交由 LLM 翻譯潤稿最快且能一併修正 ASR 專有名詞；全離線環境則 `2b` 最平衡 |

> [!TIP]
> **不會用 GitHub？直接複製下面這段給你的 AI 助手（如 Antigravity、Cursor、Claude Code）即可自動安裝：**
> ```text
> 請幫我把 https://github.com/ek0519/Transcribe-2.0.git clone 到桌面 (~/Desktop/Transcribe-2.0)，依照 README 完成所有後端、前端與 Chrome 擴充功能的安裝（檢查 Homebrew、安裝 yt-dlp/ffmpeg/uv/pnpm、執行 uv sync、並在 frontend 與 chrome-extension 分別執行 pnpm install && pnpm build），接著啟動後端 `.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000` 與前端 `cd frontend && pnpm dev`（開啟 http://127.0.0.1:3000），並一步步引導我在 Chrome 載入 ~/Desktop/Transcribe-2.0/chrome-extension/dist/chrome-mv3。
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

# 3. （選用）建立 .env 設定 OpenAI 相容 LLM（供會議摘要與 SRT 自動潤稿使用；未設定則自動跳過 SRT 潤稿）
cp .env.example .env

# 4. 啟動後端服務（預設於 127.0.0.1:8000）
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000

# 5. 另開終端機啟動前端網頁應用（預設於 127.0.0.1:3000）
cd frontend
pnpm install
pnpm dev
```

### `.env` 環境變數設定（選用，供會議摘要與 SRT 自動潤稿）

```dotenv
MEETING_LLM_BASE_URL=https://api.openai.com/v1   # OpenAI 相容端點（Ollama / LM Studio / CLIProxyAPI 皆可）
MEETING_LLM_API_KEY=                             # API Key（本機無驗證代理可留空）
MEETING_LLM_MODEL=gpt-6.1-terra                  # 預設模型名稱
# CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
```

> [!TIP]
> **沒有獨立 API Key？推薦搭配 [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)**：可將既有的 AI 訂閱模型（Claude、ChatGPT、Gemini 等）轉成標準本機 OpenAI 相容介面（例如將 `MEETING_LLM_BASE_URL` 設為 `http://127.0.0.1:8317/v1`）。若未設定 `.env`，語音轉錄、即時雙語字幕與原始 `.srt` 輸出皆可正常運作，僅自動跳過 SRT LLM 潤稿。

啟動後可開啟：
* **網頁應用（即時麥克風 / 會議摘要 / OBS 控制）**：`http://127.0.0.1:3000`（支援 `zh-TW` / `en` / `ja` 介面語系切換）
* **Scalar API 文件**：`http://127.0.0.1:8000/docs`

![Scalar API Reference](docs/images/scalar-docs.png)

### 後端處理流程

```mermaid
flowchart TD
    subgraph Inputs["輸入來源（Clients & Transports）"]
        EXT["Chrome Extension / Web UI\nWebSocket 16kHz PCM"]
        OBS["OBS Studio 推流\nUDP mpegts :9001"]
        API["REST API / FastMCP / CLI\nYouTube 網址・影音檔上傳"]
        MTG_IN["會議 Web UI /meetings\n音檔上傳・15s WAV 分段錄音（IndexedDB）"]
    end

    subgraph Prep["音訊前處理與排程（FastAPI）"]
        WS["WS /api/v1/ws/transcribe\nSilero VAD / RMS 即時切段"]
        OBS_FF["OBS Stream Receiver\nffmpeg 解碼 16kHz PCM"]
        JOB["JobService 背景佇列\nyt-dlp 下載 / ffmpeg 轉 16kHz WAV"]
        MTG_SVC["MeetingService\nUUID 磁碟持久化・ffmpeg 合併・重啟恢復"]
    end

    subgraph MLX["Apple Silicon MLX 推論核心（GPU 互斥鎖）"]
        ASR["ModelService\nCohere Transcribe 2.0（Nano / 2B）"]
        TR["TranslationService（選用）\nPLaMo 3 Translate 0.8B / 2B / 8B"]
    end

    subgraph Out["後處理、AI 摘要與輸出"]
        CC["TranscriptService\nOpenCC s2tw 繁體轉換・斷句與時間軸"]
        SUM["MeetingSummaryService\nopenai-agents + prompt 檔・Map-Reduce"]
        LIVE["即時字幕推送\nChrome 懸浮 / 側邊欄 / OBS /obs"]
        FILES["檔案輸出 outputs/\n.txt・.json・.srt"]
        MTG_OUT["會議工作區 outputs/meetings/\nmeta.json・transcript.txt・summary.md\nMilkdown 編輯 + 5s 自動儲存（PATCH）"]
    end

    EXT --> WS
    OBS --> OBS_FF --> WS
    API --> JOB
    MTG_IN --> MTG_SVC

    WS --> ASR
    JOB --> ASR
    MTG_SVC --> ASR
    ASR --> CC
    CC -->|開啟翻譯| TR
    TR --> LIVE
    CC -->|純 ASR 即時字幕| LIVE
    CC -->|批次／SRT 任務| FILES
    CC -->|會議逐字稿| SUM
    SUM --> MTG_OUT
    MTG_OUT -->|免重跑 ASR 重新整理| SUM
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
   - URL 填入 `http://127.0.0.1:3000/obs`（支援 `?size=34&color=ffffff&bg=0.55&lines=2&align=bottom`，跨機改填 Mac 區網 IP）。
   - 尺寸設為 `1920 × 260`，放在畫面底部並確保圖層在攝影機／螢幕來源**上方**。
2. **設定 OBS 音訊推流（設定 → 輸出 → 進階 → 錄製）**：
   - 類型選 **自訂輸出（FFmpeg）** → **輸出至 URL**：`udp://127.0.0.1:9001`，容器格式：`mpegts`，音訊編碼器：`mp2`（或 `aac`）。
3. **加入控制面板（選用 Dock）**：
   - 在 OBS「停靠視窗 → 自訂瀏覽器停靠視窗」加入 `http://127.0.0.1:3000/subtitles`（純 ASR 預設使用 `2b`，開啟翻譯 Switch 自動切為 `nano`）。
4. **開始使用**：在 `/subtitles` 點擊 **「接收 OBS 串流」**，再到 OBS 按 **「開始錄製」**（直播時同步按 **「開始串流」**）即可。

---

## 4. 影音檔案轉 `.srt` 字幕檔（單一語言＋時間軸）

透過 `POST /api/v1/jobs/upload/srt`（與 MCP 工具 `transcribe_file_srt`）上傳 `.mp4`、`.mov`、`.mkv`、`.mp3`、`.m4a`、`.wav` 等影音檔案，後端會自動先透過 `ffmpeg` 轉為 16kHz 單聲道 WAV 音檔，再以指定單一語言進行 VAD 切段與辨識，產出含時間軸的 `.srt` 字幕檔：

- **可選 LLM 自動潤稿（`.cleaned.srt`）**：若於 `.env` 有設定 OpenAI 相容端點（填入 `MEETING_LLM_API_KEY` 或自訂 `MEETING_LLM_BASE_URL`），系統會在產出原始 `.srt` 後**自動透過 LLM 校對**（去除口語贅詞、數字轉阿拉伯數字、修正專有名詞，並嚴格保留每一條時間軸）另存 `.cleaned.srt`（可由 `?format=cleaned_srt` 下載）；**若未設定則自動跳過**（亦可傳 `proofread=false` 手動關閉）。

```bash
# 上傳 MP4 / 音檔提交單語 SRT 轉錄任務（可調 vad_merge_gap_s / vad_max_chunk_s / max_chars / proofread）
curl -X POST http://127.0.0.1:8000/api/v1/jobs/upload/srt \
  -F "file=@./video.mp4" \
  -F "language=zh" \
  -F "model=2b"

# 查詢進度與下載原始 .srt 或潤飾後的 .cleaned.srt（亦存於 outputs/）
curl http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>
curl -O "http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>/download?format=srt"
curl -O "http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>/download?format=cleaned_srt"
```

- **逐字稿文章潤稿（`POST /api/v1/transcripts/proofread` / MCP `proofread_transcript`）**：複用同一個 `.env` OpenAI 相容端點，將純文字或本機逐字稿檔（`.txt`）分段潤稿為含小標題的繁體中文／多語系 Markdown 文章（可傳 `file_path` 與 `save_output=true` 另存 `.proofread.md`）。

---

## 5. 會議錄音與 AI 摘要（`/meetings`）

開啟 `http://127.0.0.1:3000/meetings` 可將長會議語音轉錄並透過 `openai-agents` 產出結構化五段式 Markdown 會議紀錄，支援 **Milkdown WYSIWYG 編輯器**直接編修摘要、修改標題與逐字稿，並於 **5 秒閒置後自動儲存**（亦支援 `.md` / `.txt` 下載與歷史紀錄管理）：

- **雙模式音訊輸入**：
  1. **上傳音檔**：支援 iPhone `.m4a`、Android 音檔、`.mp3`、`.wav`、`.mp4`、`.ogg`、`.webm` 等檔案（`POST /api/v1/meetings/upload`）。
  2. **瀏覽器麥克風分段錄音**：透過 `AudioWorklet` 每 15 秒封裝獨立 16kHz 單聲道 WAV 分段，先持久化於瀏覽器 `IndexedDB` 再上傳（`POST /api/v1/meetings/chunks`），支援最多 10 次指數退避自動重試、手動立即重試與頁面重載後自動偵測續傳。
- **LLM 環境變數設定**（複製 `.env.example` 為 `.env`，同時供會議摘要與 SRT 自動潤稿共用）：
  - `MEETING_LLM_BASE_URL`：OpenAI 相容 API Base URL（預設 `https://api.openai.com/v1`）。
  - `MEETING_LLM_API_KEY`：API Key（選填；本地代理伺服器可留空）。
  - `MEETING_LLM_MODEL`：預設模型（可於 `/meetings` 下拉選單即時切換）。
  - **推薦搭配 [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)**：可將既有的 AI 訂閱模型（如 Claude、ChatGPT、Gemini 等）轉成標準本機 OpenAI 相容介面（例如設為 `MEETING_LLM_BASE_URL=http://127.0.0.1:8317/v1`），免另外購買 API 額度即可驅動會議摘要與 SRT 潤稿。
- **可編輯提示詞與超長逐字稿支援**：
  - 系統提示詞優先讀取專案根目錄自訂檔 `prompts/meeting_summary.md`（已加入 `.gitignore`，不影響 `git pull`）；若未建立則自動使用內建 `app/prompts/meeting_summary.md`，每次執行摘要時動態讀取，修改後無需重啟伺服器即可生效。
  - 逐字稿超過 30,000 字元時自動啟用兩階段 Map-Reduce 分段彙整；亦支援免重跑 ASR 直接重新生成摘要。
- **REST API 與 FastMCP 工具**：
  - **REST**：`POST /api/v1/meetings/upload`、`POST /api/v1/meetings/chunks`、`GET /api/v1/meetings/llm-models`、`GET /api/v1/meetings`、`GET /api/v1/meetings/{meeting_id}`、`PATCH /api/v1/meetings/{meeting_id}`、`GET /api/v1/meetings/{meeting_id}/download?format=md|txt`、`POST /api/v1/meetings/{meeting_id}/summarize`、`DELETE /api/v1/meetings/{meeting_id}`。
  - **FastMCP**：`summarize_meeting_file`、`list_meetings`、`get_meeting`、`update_meeting`、`resummarize_meeting`。

---

## 6. Agent Skills（`.agents/skills/`）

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
├── app/                     # FastAPI 後端服務 (routers / services / mcp)
├── frontend/                # TanStack Start SPA 網頁應用 (Base UI + Milkdown + zh-TW/en/ja)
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
