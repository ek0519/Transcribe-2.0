"""Service for post-processing transcripts (OpenCC) and saving output files."""

import json
from pathlib import Path
import re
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

    @staticmethod
    def format_srt_timestamp(seconds: float) -> str:
        """Format seconds into SRT timestamp HH:MM:SS,mmm."""
        total_ms = max(0, int(round(seconds * 1000)))
        ms = total_ms % 1000
        total_s = total_ms // 1000
        s = total_s % 60
        total_m = total_s // 60
        m = total_m % 60
        h = total_m // 60
        return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"

    @staticmethod
    def split_segment_for_srt(
        text: str,
        start: float,
        end: float,
        max_chars: int = 42,
    ) -> list[dict[str, Any]]:
        """Split a long VAD segment at punctuation/spaces with proportional timestamps."""
        cleaned = text.strip()
        if not cleaned:
            return []
        if len(cleaned) <= max_chars or end <= start:
            return [{"text": cleaned, "start": start, "end": end}]

        parts = [
            p.strip()
            for p in re.split(r"(?<=[。？！，、；,.?!;])\s*", cleaned)
            if p.strip()
        ]
        if len(parts) <= 1:
            parts = [cleaned[i : i + max_chars] for i in range(0, len(cleaned), max_chars)]

        grouped: list[str] = []
        buf = ""
        for part in parts:
            if not buf:
                buf = part
            elif len(buf) + 1 + len(part) <= max_chars:
                sep = "" if re.search(r"[\u4e00-\u9fff，。？！、；：]$", buf) else " "
                buf = f"{buf}{sep}{part}"
            else:
                grouped.append(buf)
                buf = part
        if buf:
            grouped.append(buf)

        total_len = sum(len(g) for g in grouped) or 1
        duration = end - start
        cursor = start
        cues: list[dict[str, Any]] = []
        for idx, chunk in enumerate(grouped):
            if idx == len(grouped) - 1:
                cue_end = end
            else:
                cue_end = cursor + duration * (len(chunk) / total_len)
            cues.append({"text": chunk, "start": cursor, "end": cue_end})
            cursor = cue_end
        return cues

    def build_srt(
        self,
        segments: list[dict[str, Any]],
        max_chars: int = 42,
    ) -> str:
        """Build SRT subtitle text from timestamped ASR segments."""
        cues: list[dict[str, Any]] = []
        for seg in segments:
            text = str(seg.get("text", "")).strip()
            if not text:
                continue
            start = float(seg.get("start", 0.0))
            end = float(seg.get("end", start))
            cues.extend(self.split_segment_for_srt(text, start, end, max_chars=max_chars))

        blocks: list[str] = []
        for idx, cue in enumerate(cues, start=1):
            t_start = self.format_srt_timestamp(cue["start"])
            t_end = self.format_srt_timestamp(cue["end"])
            blocks.append(f"{idx}\n{t_start} --> {t_end}\n{cue['text']}")
        return "\n\n".join(blocks) + ("\n" if blocks else "")

    def save_srt(
        self,
        stem: str,
        segments: list[dict[str, Any]],
        max_chars: int = 42,
    ) -> Path:
        """Render and save an .srt subtitle file under outputs/."""
        srt_path = self.output_dir / f"{stem}.srt"
        srt_text = self.build_srt(segments, max_chars=max_chars)
        srt_path.write_text(srt_text, encoding="utf-8")
        return srt_path
