# Developer Guide

本文件提供 **Transcribe 2.0** 的專案架構、開發指令、WebSocket 協定與 MCP 整合細節。

---

## 1. 專案架構

```text
transcribe-2.0/
├── app/
│   ├── main.py                      # FastAPI 進入點 (CORSMiddleware / Scalar /docs / /mcp)
│   ├── cli.py                       # CLI 工具 (uv run python -m app.cli)
│   ├── config.py                    # 路徑、MODEL_ALIASES、CORS_ORIGINS、預設模型與語言
│   ├── schemas.py                   # Pydantic OpenAPI 資料模型
│   ├── routers/
│   │   ├── system.py                # /api/v1/health, /models/switch, /youtube/info
│   │   ├── jobs.py                  # /api/v1/jobs/* 非同步轉錄與下載
│   │   ├── meetings.py              # /api/v1/meetings/* 會議錄音、摘要與 PATCH 編輯
│   │   └── ws.py                    # WS /api/v1/ws/transcribe 即時音訊與可調 VAD
│   ├── mcp/
│   │   └── server.py                # FastMCP 工具層（複用 app/services，含 update_meeting）
│   └── services/                    # 共用核心商業邏輯
│       ├── download_service.py      # yt-dlp + ffmpeg (16kHz mono WAV)
│       ├── model_service.py         # MLX ASR 單一常駐快取 + Metal GPU 互斥鎖
│       ├── transcript_service.py    # OpenCC (s2tw) + .txt/.json/.srt 存檔
│       ├── translation_service.py   # PLaMo 3 Translate 0.8B MLX 延遲載入
│       ├── job_service.py           # ThreadPoolExecutor 非同步任務佇列
│       └── meeting_service.py       # 會議音訊分段持久化、摘要排程與磁碟編輯
├── frontend/                        # TanStack Start SPA 前端 (Base UI + Tailwind v4 + Milkdown)
│   ├── src/
│   │   ├── routes/                  # /, /meetings, /subtitles, /obs
│   │   ├── components/              # AppShell, ui/ (shadcn Base UI), meetings/ (MilkdownEditor 等)
│   │   ├── lib/                     # api.ts (VITE_API_BASE), audio.ts, meeting-idb.ts, i18n (zh-TW/en/ja)
│   │   └── __tests__/               # Vitest 單元測試
│   ├── components.json              # shadcn Base UI (base-nova) 設定
│   └── vite.config.ts               # TanStack Start SPA + Vite proxy (:3000 -> :8000)
├── chrome-extension/                # Chrome MV3 擴充功能 (WXT + Preact + TS)
│   ├── src/
│   │   ├── entrypoints/             # background.ts, content.tsx, offscreen/, sidepanel/
│   │   ├── components/              # SubtitleOverlay.tsx, SettingsForm.tsx
│   │   ├── lib/                     # api/, i18n/, storage/, subtitles/, audio/
│   │   └── types/protocol.ts        # ExtensionSettings & WebSocket 型別定義
│   └── tests/                       # Vitest 單元測試
├── tests/                           # 後端 pytest 自動化測試
├── docs/images/                     # README 截圖
└── pyproject.toml                   # Python 依賴與 scripts 設定
```

---

## 2. 後端開發

### 開發模式啟動（支援熱重載）

```bash
.venv/bin/uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
# 或使用：uv run fastapi dev app/main.py
```

* **Scalar API Reference**：`http://127.0.0.1:8000/docs`
* **OpenAPI Schema**：`http://127.0.0.1:8000/openapi.json`
* **後端測試**：`.venv/bin/pytest -v`
* **CORS 設定**：透過 `CORS_ORIGINS` 環境變數設定允許來源（預設 `["http://localhost:3000", "http://127.0.0.1:3000"]`）。
* **會議編輯 API / MCP**：`PATCH /api/v1/meetings/{meeting_id}`（與 FastMCP 工具 `update_meeting`）支援局部更新 `title`、`summary`（`summary.md`）與 `transcript`（`transcript.txt`），若會議仍在處理中則回傳 `409 Conflict`。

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

## 3. 前端開發（TanStack Start SPA + Base UI + Milkdown）

前端位於 `frontend/`，採用 **TanStack Start（SPA 模式）**、**shadcn/ui（Base UI `@base-ui/react`，不使用 Radix UI）**、**Tailwind CSS v4** 與 **`@milkdown/crepe`**，並內建 `zh-TW` / `en` / `ja` 三語介面切換。

```bash
cd frontend
pnpm install
pnpm dev          # 啟動開發伺服器於 http://127.0.0.1:3000
pnpm typecheck    # TypeScript 型別檢查 (tsc --noEmit)
pnpm vitest run   # Vitest 單元測試
pnpm build        # 產出 SPA 建置檔
```

* **新增 shadcn Base UI 元件**：`cd frontend && pnpm dlx shadcn@latest add <component>`（依 `components.json` 的 `base-nova` 風格生成）。
* **Proxy 與跨網域設定**：開發模式下 `vite.config.ts` 會自動將 `/api`（含 WebSocket）、`/mcp`、`/docs`、`/openapi.json` 代理至 `http://127.0.0.1:8000`；若前端獨立部署於其他網域，可設定 `VITE_API_BASE` 並於後端調整 `CORS_ORIGINS`。

---

## 4. Chrome Extension 開發

```bash
cd chrome-extension
pnpm install
pnpm dev         # WXT 開發模式（自動重載）
pnpm typecheck   # TypeScript 型別檢查
pnpm test        # Vitest 單元測試
pnpm build       # 產出 dist/chrome-mv3/
```

---

## 5. 注意事項

* **Metal GPU 互斥鎖**：所有 `mlx_audio.stt` 與 `mlx_lm` 推論必須經由 `ModelService` 與 `TranslationService` 執行，避免統一記憶體競爭。
* **AI Agent 規範**：詳見根目錄 [AGENTS.md](../AGENTS.md)。
