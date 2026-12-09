# Cohere Transcribe 2.0 (MLX / Apple Silicon)

基於 **Apple Silicon MLX** 的本地語音轉文字（ASR）與翻譯工具，提供 **Web 介面**、**FastAPI REST / WebSocket 服務** 與 **CLI 工具**。整合 `yt-dlp`、`ffmpeg`、`mlx-audio`（`CohereLabs/cohere-transcribe-2.0`）、`mlx-lm`（`PLaMo 3 Translate`）與 `OpenCC`，支援將 YouTube 影片、本地音檔或即時麥克風語音快速轉錄為**台灣繁體中文**（及多國語言）逐字稿，並可選擇同步進行本地翻譯。

---

## 功能特色

* **多種輸入方式**：YouTube 影片連結、本地音檔／影片上傳、瀏覽器麥克風即時串流轉錄（WebSocket）。
* **Apple Silicon 原生加速**：透過 MLX 執行 `Cohere Transcribe 2.0`（2B / Nano / 8-bit 量化），並以執行緒鎖保護單一常駐模型，避免記憶體爭用。
* **台灣繁體中文自動轉換**：中文轉錄結果預設透過 `OpenCC (s2tw)` 轉為台灣慣用繁體中文（可透過 `--simplified` 或參數關閉）。
* **本地即時／批次翻譯**：整合 `pfnet/plamo-3-translate-0.8b-MLX-4bit`（`mlx-lm`），可在轉錄完成後自動翻譯為指定目標語言。
* **音檔快取與標準化**：自動以 `ffmpeg` 轉為 16kHz 單聲道 WAV，重複處理同一支 YouTube 影片會直接重用快取。

---

## 資料夾結構

```text
Transcribe-2.0/
├── app/
│   ├── main.py                      # FastAPI 進入點、lifespan 與首頁靜態介面
│   ├── cli.py                       # CLI 工具進入點 (共用 app/services)
│   ├── config.py                    # 路徑設定、預設語言與模型別名對照表
│   ├── schemas.py                   # Pydantic 請求 / 回應資料模型
│   ├── routers/
│   │   ├── jobs.py                  # 任務提交、進度查詢與結果下載 API
│   │   ├── system.py                # 健康檢查、模型切換與 YouTube 資訊 API
│   │   └── ws.py                    # WebSocket 即時串流語音轉錄端點
│   ├── services/
│   │   ├── download_service.py      # yt-dlp 下載與 ffmpeg 16kHz 單聲道 WAV 轉檔
│   │   ├── model_service.py         # MLX 模型常駐快取與執行緒安全推論鎖
│   │   ├── transcript_service.py    # OpenCC 繁簡轉換 (s2tw) 與 .txt / .json 輸出
│   │   ├── translation_service.py   # PLaMo 3 Translate 本地 MLX 翻譯服務
│   │   └── job_service.py           # 非同步背景任務排程與狀態追蹤
│   └── static/
│       └── index.html               # 內建 Web 操作介面
├── .agents/skills/
│   └── youtube-transcribe/SKILL.md  # Agent 自動執行 YouTube 轉錄工作流定義
├── downloads/                       # YouTube 音檔與上傳檔案快取 (16kHz mono WAV)
├── outputs/                         # 轉錄結果 (.txt / .json / 整理版 .md)
├── pyproject.toml                   # uv / Python 專案設定與相依套件宣告
├── .python-version                  # 鎖定 Python 3.12（相容 MLX 預編譯套件）
├── AGENTS.md                        # AI Agent 協作規範與專案慣例
└── README.md
```

---

## 環境需求與安裝

### 系統需求

* **macOS（Apple Silicon）**：建議 16 GB 以上統一記憶體以流暢運行 2B BF16 模型
* **系統工具**：`yt-dlp`、`ffmpeg`、`uv`

```bash
brew install yt-dlp ffmpeg uv
```

### 安裝 Python 相依套件（推薦使用 `uv`）

專案已內建 `pyproject.toml` 與 `.python-version`（鎖定 Python 3.12），直接執行：

```bash
uv sync
```

*(若預設 PyPI 連線較慢，可改用鏡像來源：)*

```bash
uv sync --default-index https://mirrors.aliyun.com/pypi/simple/
```

---

## 支援模型

### 語音轉錄模型（ASR）

| 別名 | Hugging Face 模型 ID | 說明 |
| :--- | :--- | :--- |
| `2b`（預設） | `mlx-community/cohere-transcribe-2.0-bf16` | 2.15B 主模型，專有名詞與標點準確度最高（M4 約 23× 實時） |
| `nano` | `mlx-community/cohere-transcribe-2.0-nano-bf16` | 450M 輕量版，速度極快（M4 約 61× 實時），即時串流預設模型 |
| `2b-8bit` | `mlx-community/cohere-transcribe-2.0-8bit` | 2B 8-bit 量化版，記憶體佔用更低 |
| `nano-8bit` | `mlx-community/cohere-transcribe-2.0-nano-8bit` | Nano 8-bit 量化版 |

### 翻譯模型（選用）

* 預設模型：`pfnet/plamo-3-translate-0.8b-MLX-4bit`（僅在指定 `translate_to` 時延遲載入）

> **提示**：首次呼叫模型時會自動從 Hugging Face 下載權重並快取於本機。

---

## 使用方式

### 1. 啟動 FastAPI 服務與 Web 介面

```bash
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

或使用 `uv run`：

```bash
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
```

啟動後可開啟：
* **Web 操作介面**：`http://127.0.0.1:8000/`
* **Swagger API 互動式文件**：`http://127.0.0.1:8000/docs`

#### 主要 API 端點

| 方法 | 路徑 | 說明 |
| :--- | :--- | :--- |
| `GET` | `/` | 內建 Web 操作介面 |
| `GET` | `/api/v1/health` | 健康檢查與目前常駐模型狀態 |
| `POST` | `/api/v1/models/switch` | 手動預熱或切換常駐模型（`2b` ↔ `nano` 等） |
| `POST` | `/api/v1/youtube/info` | 預覽 YouTube 影片標題、片長與語言 |
| `POST` | `/api/v1/jobs/youtube` | 提交 YouTube 非同步轉錄任務（支援 `translate_to`），回傳 `job_id` |
| `POST` | `/api/v1/jobs/upload` | 上傳本地音檔／影片進行非同步轉錄（支援 `translate_to`） |
| `GET` | `/api/v1/jobs` | 列出所有任務 |
| `GET` | `/api/v1/jobs/{job_id}` | 查詢任務進度、完整逐字稿與翻譯結果 |
| `GET` | `/api/v1/jobs/{job_id}/download?format=txt\|json` | 下載轉錄結果檔案 |
| `WS` | `/api/v1/ws/transcribe` | 即時串流轉錄（接收 16kHz float32 mono PCM，支援 `model`、`language`、`traditional_chinese`、`translate_to` 參數） |

### 2. CLI 工具

```bash
# 轉錄中文 YouTube 影片（預設 2b 模型 + 繁體中文）
.venv/bin/python -m app.cli "https://www.youtube.com/watch?v=..."

# 轉錄英文影片並改用 nano 模型
.venv/bin/python -m app.cli "https://www.youtube.com/watch?v=..." --model nano --language en

# 轉錄本地音檔並保留簡體中文
.venv/bin/python -m app.cli path/to/audio.wav --simplified
```

使用 `uv sync` 安裝後，也可以直接執行：

```bash
uv run transcribe "https://www.youtube.com/watch?v=..."
```

#### 常用 CLI 參數

* `-m, --model`：模型別名（`2b`、`nano`、`2b-8bit`、`nano-8bit`）或 Hugging Face ID（預設：`2b`）
* `-l, --language`：語言代碼，如 `zh`、`en`、`ja`、`ko`（預設：`zh`）
* `--no-punctuation`：關閉標點符號
* `--no-vad`：關閉 VAD 分段（長音檔建議保持開啟）
* `--max-tokens`：單段最大輸出 token 數（預設：`512`）
* `--output-dir`：轉錄結果輸出資料夾（預設：`outputs`）
* `--simplified`：保留簡體中文輸出（預設中文模式下自動轉繁體中文）

---

## 常見問題

* **無法下載 YouTube 影片**：請確認 `yt-dlp` 與 `ffmpeg` 已安裝且在 `PATH` 中，必要時執行 `brew upgrade yt-dlp` 更新至最新版。
* **Python 版本相容性**：MLX 套件目前以 Python 3.12／3.13 支援最完整，專案已透過 `.python-version` 固定使用 Python 3.12。
* **記憶體使用過高**：若裝置為 16 GB 以下記憶體或需同時進行翻譯，建議改用 `2b-8bit`、`nano` 或 `nano-8bit` 模型。
