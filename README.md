# Cohere Transcribe 2.0 (MLX / Apple Silicon)

基於 **Apple Silicon MLX** 的本地語音轉文字（ASR）工具與 **FastAPI** 服務，整合 `yt-dlp`、`ffmpeg`、`mlx-audio`（`CohereLabs/cohere-transcribe-2.0`）與 `OpenCC`，支援將 YouTube 影片或本地音檔快速轉錄為**台灣繁體中文**（及多國語言）逐字稿。

---

## 資料夾結構

```text
transcribe-2.0/
├── app/
│   ├── main.py                      # FastAPI 進入點與生命週期管理 (lifespan)
│   ├── cli.py                       # CLI 工具進入點 (共用 app/services)
│   ├── config.py                    # 路徑設定、預設語言與模型別名對照表
│   ├── schemas.py                   # Pydantic 請求 / 回應資料模型
│   ├── routers/
│   │   ├── jobs.py                  # 任務提交、進度查詢與結果下載 API
│   │   └── system.py                # 健康檢查、模型切換與 YouTube 資訊 API
│   └── services/
│       ├── download_service.py      # yt-dlp 下載與 ffmpeg 16kHz 單聲道 WAV 轉檔
│       ├── model_service.py         # MLX 模型常駐快取與執行緒安全推論鎖
│       ├── transcript_service.py    # OpenCC 繁簡轉換 (s2tw) 與 .txt / .json 輸出
│       └── job_service.py           # 非同步背景任務排程與狀態追蹤
├── .agents/skills/
│   └── youtube-transcribe/SKILL.md  # Agent 自動執行 YouTube 轉錄工作流定義
├── downloads/                       # YouTube 音檔與上傳檔案快取 (16kHz mono WAV)
├── outputs/                         # 轉錄結果 (.txt / .json / 整理版 .md)
├── .venv/                           # Python 虛擬環境
├── AGENTS.md                        # AI Agent 協作規範與專案慣例
└── README.md
```

---

## 環境需求與安裝

* macOS（Apple Silicon，建議 16 GB 統一記憶體以上以流暢運行 2B BF16）
* `yt-dlp`、`ffmpeg`（可透過 Homebrew 安裝：`brew install yt-dlp ffmpeg`）
* `uv`（或 Python 3.12+）

```bash
uv venv .venv
uv pip install --python .venv/bin/python -U "mlx-audio @ git+https://github.com/Blaizzy/mlx-audio.git" \
  huggingface_hub opencc-python-reimplemented fastapi "uvicorn[standard]" python-multipart
```
*(若預設 PyPI 連線較慢，可加上 `--default-index https://mirrors.aliyun.com/pypi/simple/` 加速。)*

---

## 支援模型別名

| 別名 | Hugging Face 模型 ID | 說明 |
| :--- | :--- | :--- |
| `2b`（預設） | `mlx-community/cohere-transcribe-2.0-bf16` | 2.15B 主模型，專有名詞與標點準確度最高（M4 約 23× 實時） |
| `nano` | `mlx-community/cohere-transcribe-2.0-nano-bf16` | 450M 輕量版，速度極快（M4 約 61× 實時） |
| `2b-8bit` | `mlx-community/cohere-transcribe-2.0-8bit` | 2B 8-bit 量化版，記憶體佔用更低 |
| `nano-8bit` | `mlx-community/cohere-transcribe-2.0-nano-8bit` | Nano 8-bit 量化版 |

---

## 使用方式

### 1. FastAPI 服務

啟動伺服器：

```bash
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
```

啟動後可開啟互動式文件：`http://127.0.0.1:8000/docs`

主要端點：
* `GET /api/v1/health` — 健康檢查與目前常駐模型狀態
* `POST /api/v1/youtube/info` — 預覽 YouTube 影片標題、片長與語言
* `POST /api/v1/jobs/youtube` — 提交 YouTube 非同步轉錄任務，回傳 `job_id`
* `POST /api/v1/jobs/upload` — 上傳本地音檔/影片進行非同步轉錄
* `GET /api/v1/jobs` / `GET /api/v1/jobs/{job_id}` — 查詢任務進度與完整逐字稿
* `GET /api/v1/jobs/{job_id}/download?format=txt|json` — 下載輸出檔案
* `POST /api/v1/models/switch` — 手動預熱或切換常駐模型（`2b` ↔ `nano`）

### 2. CLI 工具

```bash
# 轉錄中文 YouTube 影片（預設 2b 模型 + 繁體中文）
.venv/bin/python -m app.cli "https://www.youtube.com/watch?v=..."

# 轉錄英文影片並改用 nano 模型
.venv/bin/python -m app.cli "https://www.youtube.com/watch?v=..." --model nano --language en

# 轉錄本地音檔並保留簡體中文
.venv/bin/python -m app.cli path/to/audio.wav --simplified
```
