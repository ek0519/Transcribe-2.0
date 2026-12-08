"""Service for post-processing transcripts (OpenCC) and saving output files."""

import json
from pathlib import Path
from typing import Any

from opencc import OpenCC

from app.config import OUTPUT_DIR


class TranscriptService:
    """Converts Simplified Chinese transcripts to Traditional Chinese and writes .txt/.json."""

    def __init__(self, output_dir: Path = OUTPUT_DIR) -> None:
        self.output_dir = output_dir
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self._cc = OpenCC("s2tw")

    def convert_text(
        self,
        text: str,
        language: str,
        traditional_chinese: bool = True,
    ) -> str:
        """Convert Simplified Chinese text to Taiwan Traditional Chinese when enabled."""
        if language.lower().startswith("zh") and traditional_chinese:
            return self._cc.convert(text)
        return text

    def postprocess_and_save(
        self,
        stem: str,
        payload: dict[str, Any],
        language: str,
        traditional_chinese: bool = True,
    ) -> tuple[Path, Path, dict[str, Any]]:
        """Optionally convert Chinese text to Traditional Chinese and save .txt and .json."""
        if language.lower().startswith("zh") and traditional_chinese:
            payload["text"] = self.convert_text(
                payload["text"], language, traditional_chinese
            )
            if isinstance(payload.get("segments"), list):
                for seg in payload["segments"]:
                    if isinstance(seg, dict) and "text" in seg:
                        seg["text"] = self.convert_text(
                            seg["text"], language, traditional_chinese
                        )

        txt_path = self.output_dir / f"{stem}.txt"
        json_path = self.output_dir / f"{stem}.json"

        txt_path.write_text(payload["text"].strip() + "\n", encoding="utf-8")
        json_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        return txt_path, json_path, payload
