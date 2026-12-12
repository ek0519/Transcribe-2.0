[English](README.md) | **繁體中文**

# Transcribe 2.0 (MLX / Apple Silicon)

基於 **Apple Silicon MLX** 的本地即時語音辨識與雙語字幕系統，包含 **FastAPI 後端服務** 與 **Chrome Extension（即時分頁雙語字幕）**。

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

---

## 專案結構

```text
transcribe-2.0/
├── app/                     # FastAPI 後端服務
├── chrome-extension/        # Chrome MV3 擴充功能 (Side Panel)
│   └── dist/chrome-mv3/     # 建置產物（供 Chrome 載入未封裝項目）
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
