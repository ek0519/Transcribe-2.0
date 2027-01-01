"""Service for post-processing transcripts (OpenCC) and saving .txt/.json/.srt files."""

from functools import lru_cache
import json
import math
from pathlib import Path
import re
from typing import Any

from opencc import OpenCC

from app.config import OUTPUT_DIR

_SRT_CLAUSE_RE = re.compile(r"[^。？！，、；,.?!;]+[。？！，、；,.?!;]*|[。？！，、；,.?!;]+")
_CJK_PUNCT = frozenset("，。？！、；：")


def _ends_with_cjk(text: str) -> bool:
    ch = text[-1]
    return "\u4e00" <= ch <= "\u9fff" or ch in _CJK_PUNCT


def _wrap_oversized_part(part: str, max_chars: int) -> list[str]:
    """Wrap an oversized clause on word boundaries when spaces exist; hard-slice otherwise."""
    if " " not in part:
        return [part[i : i + max_chars] for i in range(0, len(part), max_chars)]
    chunks: list[str] = []
    buf = ""
    for word in part.split():
        if len(word) > max_chars:
            if buf:
                chunks.append(buf)
                buf = ""
            chunks.extend(word[i : i + max_chars] for i in range(0, len(word), max_chars))
        elif not buf:
            buf = word
        elif len(buf) + 1 + len(word) <= max_chars:
            buf = f"{buf} {word}"
        else:
            chunks.append(buf)
            buf = word
    if buf:
        chunks.append(buf)
    return chunks


class TranscriptService:
    """Converts Simplified Chinese transcripts to Traditional Chinese and writes .txt/.json/.srt."""

    def __init__(self, output_dir: Path = OUTPUT_DIR) -> None:
        self.output_dir = output_dir
        self.output_dir.mkdir(parents=True, exist_ok=True)
        cc = OpenCC("s2tw")
        self._cc = cc
        self._cc_cached = lru_cache(maxsize=2048)(cc.convert)

    def convert_text(
        self,
        text: str,
        language: str,
        traditional_chinese: bool = True,
    ) -> str:
        if language.lower().startswith("zh") and traditional_chinese and text:
            return self._cc_cached(text)
        return text

    def postprocess_and_save(
        self,
        stem: str,
        payload: dict[str, Any],
        language: str,
        traditional_chinese: bool = True,
    ) -> tuple[Path, Path, dict[str, Any]]:
        if language.lower().startswith("zh") and traditional_chinese:
            payload["text"] = self.convert_text(payload["text"], language, True)
            if isinstance(payload.get("segments"), list):
                for seg in payload["segments"]:
                    if isinstance(seg, dict) and "text" in seg:
                        seg["text"] = self.convert_text(seg["text"], language, True)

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
        """Format finite seconds into SRT timestamp HH:MM:SS,mmm."""
        if not math.isfinite(seconds) or seconds <= 0.0:
            return "00:00:00,000"
        total_ms = int(round(seconds * 1000))
        total_s, ms = divmod(total_ms, 1000)
        total_m, s = divmod(total_s, 60)
        h, m = divmod(total_m, 60)
        return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"

    @staticmethod
    def split_segment_for_srt(
        text: str,
        start: float,
        end: float,
        max_chars: int = 42,
    ) -> list[dict[str, Any]]:
        """Split a long VAD segment at punctuation/hard bounds with monotonic timestamps."""
        cleaned = text.strip()
        if not cleaned:
            return []
        max_chars = max(1, int(max_chars))
        if len(cleaned) <= max_chars or end <= start:
            return [{"text": cleaned, "start": start, "end": end}]

        raw_parts = [p.strip() for p in _SRT_CLAUSE_RE.findall(cleaned) if p.strip()]
        parts: list[str] = []
        for p in raw_parts:
            if len(p) <= max_chars:
                parts.append(p)
            else:
                parts.extend(_wrap_oversized_part(p, max_chars))

        grouped: list[str] = []
        buf = ""
        for part in parts:
            if not buf:
                buf = part
            else:
                sep = "" if _ends_with_cjk(buf) else " "
                if len(buf) + len(sep) + len(part) <= max_chars:
                    buf = f"{buf}{sep}{part}"
                else:
                    grouped.append(buf)
                    buf = part
        if buf:
            grouped.append(buf)

        total_len = sum(len(g) for g in grouped) or 1
        duration = end - start
        cursor = start
        last_idx = len(grouped) - 1
        cues: list[dict[str, Any]] = []
        for idx, chunk in enumerate(grouped):
            cue_end = end if idx == last_idx else cursor + duration * (len(chunk) / total_len)
            cues.append({"text": chunk, "start": cursor, "end": cue_end})
            cursor = cue_end
        return cues

    def build_srt(self, segments: list[dict[str, Any]], max_chars: int = 42) -> str:
        cues: list[dict[str, Any]] = []
        for seg in segments:
            text = str(seg.get("text", "")).strip()
            if not text:
                continue
            start = float(seg.get("start", 0.0))
            end = float(seg.get("end", start))
            cues.extend(self.split_segment_for_srt(text, start, end, max_chars=max_chars))
        if not cues:
            return ""
        fmt = self.format_srt_timestamp
        blocks = [
            f"{idx}\n{fmt(c['start'])} --> {fmt(c['end'])}\n{c['text']}"
            for idx, c in enumerate(cues, start=1)
        ]
        return "\n\n".join(blocks) + "\n"

    def save_srt(
        self,
        stem: str,
        segments: list[dict[str, Any]],
        max_chars: int = 42,
    ) -> Path:
        srt_path = self.output_dir / f"{stem}.srt"
        srt_path.write_text(self.build_srt(segments, max_chars=max_chars), encoding="utf-8")
        return srt_path
