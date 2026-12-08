#!/usr/bin/env python3
"""CLI entrypoint for YouTube / audio transcription sharing app/services."""

import argparse
from pathlib import Path

from app.config import DEFAULT_LANGUAGE, DEFAULT_MODEL, OUTPUT_DIR
from app.services.download_service import DownloadService
from app.services.model_service import ModelService
from app.services.transcript_service import TranscriptService


def is_url(target: str) -> bool:
    """Return True if the input looks like an HTTP(S) URL."""
    return target.startswith(("http://", "https://"))


def main() -> None:
    parser = argparse.ArgumentParser(
        description="YouTube / 音檔轉文字 (yt-dlp + mlx-audio Cohere Transcribe 2.0)"
    )
    parser.add_argument("source", help="YouTube 網址或本地音檔路徑")
    parser.add_argument(
        "-m",
        "--model",
        default=DEFAULT_MODEL,
        help="模型別名 (2b, nano, 2b-8bit, nano-8bit) 或 Hugging Face ID (預設: 2b)",
    )
    parser.add_argument(
        "-l",
        "--language",
        default=DEFAULT_LANGUAGE,
        help="語言代碼，例如 zh, en, ja, ko (預設: zh)",
    )
    parser.add_argument(
        "--no-punctuation",
        action="store_true",
        help="關閉標點符號",
    )
    parser.add_argument(
        "--no-vad",
        action="store_true",
        help="關閉 VAD 分段（長音檔建議保持開啟）",
    )
    parser.add_argument(
        "--max-tokens",
        type=int,
        default=512,
        help="單段最大輸出 token 數 (預設: 512)",
    )
    parser.add_argument(
        "--output-dir",
        default="outputs",
        help="轉錄結果輸出資料夾 (預設: outputs)",
    )
    parser.add_argument(
        "--simplified",
        action="store_true",
        help="保留簡體中文輸出（預設在中文模式下自動轉為繁體中文）",
    )
    args = parser.parse_args()

    out_dir = Path(args.output_dir)
    if not out_dir.is_absolute():
        out_dir = OUTPUT_DIR.parent / out_dir

    download_svc = DownloadService()
    model_svc = ModelService()
    transcript_svc = TranscriptService(output_dir=out_dir)

    if is_url(args.source):
        print("[yt-dlp] 正在取得影片資訊與音檔...")
        audio_path, title = download_svc.download_youtube_audio(args.source)
    else:
        audio_path = Path(args.source).expanduser().resolve()
        title = audio_path.stem

    print(f"[mlx-audio] 開始轉錄 (model={args.model}, language={args.language}, vad={not args.no_vad})...")
    payload = model_svc.transcribe(
        audio_path=audio_path,
        model_arg=args.model,
        language=args.language,
        punctuation=not args.no_punctuation,
        vad=not args.no_vad,
        max_tokens=args.max_tokens,
    )
    payload["title"] = title
    payload["source"] = args.source
    payload["audio"] = str(audio_path)

    txt_path, _, payload = transcript_svc.postprocess_and_save(
        stem=audio_path.stem,
        payload=payload,
        language=args.language,
        traditional_chinese=not args.simplified,
    )

    print("\n=== 轉錄結果 ===")
    print(payload["text"])
    print(
        f"\n[完成] 載入 {payload['load_time_s']}s | 轉錄 {payload['infer_time_s']}s "
        f"| 輸出: {txt_path}"
    )


if __name__ == "__main__":
    main()
