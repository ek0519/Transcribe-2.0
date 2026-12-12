# Developer Guide

本文件提供 **Transcribe 2.0** 的專案架構、開發指令、WebSocket 協定與 MCP 整合細節。

---

## 1. 專案架構

```text
transcribe-2.0/
├── app/
│   ├── main.py                      # FastAPI 進入點 (Web UI / Scalar /docs / /mcp)
│   ├── cli.py                       # CLI 工具 (uv run python -m app.cli)
│   ├── config.py                    # 路徑、MODEL_ALIASES、預設模型與語言
│   ├── schemas.py                   # Pydantic OpenAPI 資料模型
│   ├── routers/
│   │   ├── system.py                # /api/v1/health, /models/switch, /youtube/info
│   │   ├── jobs.py                  # /api/v1/jobs/* 非同步轉錄與下載
│   │   └── ws.py                    # WS /api/v1/ws/transcribe 即時音訊與可調 VAD
│   ├── mcp/
│   │   └── server.py                # FastMCP 工具層（複用 app/services）
│   ├── services/                    # 共用核心商業邏輯
│   │   ├── download_service.py      # yt-dlp + ffmpeg (16kHz mono WAV)
│   │   ├── model_service.py         # MLX ASR 單一常駐快取 + Metal GPU 互斥鎖
│   │   ├── transcript_service.py    # OpenCC (s2tw) + .txt/.json 存檔
│   │   ├── translation_service.py   # PLaMo 3 Translate 0.8B MLX 延遲載入
│   │   └── job_service.py           # ThreadPoolExecutor 非同步任務佇列
│   └── static/
│       └── index.html               # 本機麥克風即時轉錄網頁
├── chrome-extension/                # Chrome MV3 擴充功能 (WXT + Preact + TS)
│   ├── src/
│   │   ├── entrypoints/             # background.ts, content.tsx, offscreen/, sidepanel/
│   │   ├── components/              # SubtitleOverlay.tsx, SettingsForm.tsx
│   │   ├── lib/                     # api/, i18n/, storage/, subtitles/, audio/
│   │   └── types/protocol.ts        # ExtensionSettings & WebSocket 型別定義
│   └── tests/                       # Vitest 單元測試 (28 tests)
├── docs/images/                     # README 截圖
└── pyproject.toml                   # Python 依賴與 scripts 設定
```

---

## 2. 後端開發

### 開發模式啟動（支援熱重載）

```bash
uv run fastapi dev app/main.py
```

* **Scalar API Reference**：`http://127.0.0.1:8000/docs`
* **OpenAPI Schema**：`http://127.0.0.1:8000/openapi.json`
* **本機麥克風網頁**：`http://127.0.0.1:8000/`

### WebSocket 即時串流協定（`WS /api/v1/ws/transcribe`）

* **Binary Frames**：16kHz 單聲道 `Float32` PCM。
* **Client JSON (`config`)**：
  ```json
  {
    "type": "config",
    "model": "nano",
    "language": "en",
    "traditional_chinese": true,
    "translate_to": "zh-TW",
    "vad_silence_s": 0.75,
    "vad_max_s": 15.0,
    "vad_rms_threshold": 0.012
  }
  ```
* **Server JSON**：依序回傳 `ready`、`partial`（說話中每 1.2s 更新）與 `final`（含 `translated_text` 與耗時統計）。

### MCP 與 CLI

```bash
# Stdio 模式獨立啟動 FastMCP
uv run python -m app.mcp.server

# CLI 單次轉錄
uv run python -m app.cli "https://www.youtube.com/watch?v=..." --model 2b --language zh
```

*(HTTP Streamable MCP 同時掛載於 `http://127.0.0.1:8000/mcp`。)*

---

## 3. Chrome Extension 開發

```bash
cd chrome-extension
pnpm install
pnpm dev         # WXT 開發模式（自動重載）
pnpm typecheck   # TypeScript 型別檢查
pnpm test        # Vitest 單元測試
pnpm build       # 產出 dist/chrome-mv3/
```

---

## 4. 注意事項

* **Metal GPU 互斥鎖**：所有 `mlx_audio.stt` 與 `mlx_lm` 推論必須經由 `ModelService` 與 `TranslationService` 執行，避免統一記憶體競爭。
* **AI Agent 規範**：詳見根目錄 [AGENTS.md](../AGENTS.md)。
