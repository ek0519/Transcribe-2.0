"""Service for managing MLX STT and TinyASR model lifecycles and thread-safe inference."""

import gc
import threading
import time
from pathlib import Path
from typing import Any

import mlx.core as mx
from mlx_audio.stt import load
import numpy as np

from app.config import MODEL_ALIASES

TINYASR_MODEL_ID = MODEL_ALIASES["tinyasr"]
_TINYASR_LANG_MAP: dict[str, str] = {
    "zh": "zh-Hant",
    "zh-tw": "zh-Hant",
    "zh-hant": "zh-Hant",
    "zh-cn": "zh-Hans",
    "zh-hans": "zh-Hans",
}


def resolve_tinyasr_language(language: str) -> str:
    """Map project language codes (e.g. 'zh', 'en', 'ja') to TinyASR codes."""
    key = (language or "en").strip().lower()
    return _TINYASR_LANG_MAP.get(key, key)


class ModelService:
    """Keeps one STT model warm (MLX GPU or TinyASR CPU) and serializes inference."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._active_model_id: str | None = None
        self._model: Any = None
        self._tinyasr: Any = None

    @staticmethod
    def resolve_model(model_arg: str) -> str:
        """Resolve short alias (e.g. '2b', 'nano', 'tinyasr') to a model ID."""
        return MODEL_ALIASES.get(model_arg.lower(), model_arg)

    @property
    def active_model_id(self) -> str | None:
        return self._active_model_id

    def _release_current_unlocked(self) -> None:
        had_mlx = self._model is not None
        self._model = None
        self._tinyasr = None
        self._active_model_id = None
        gc.collect()
        if had_mlx:
            mx.clear_cache()

    def _ensure_loaded_unlocked(self, model_id: str) -> float:
        """Load the requested model if not already active; caller must hold self._lock."""
        if model_id == TINYASR_MODEL_ID:
            if self._tinyasr is not None and self._active_model_id == model_id:
                return 0.0
            if self._model is not None or self._tinyasr is not None:
                self._release_current_unlocked()
            t0 = time.perf_counter()
            from tinyasr_kit import Transcriber

            self._tinyasr = Transcriber()
            self._active_model_id = model_id
            return round(time.perf_counter() - t0, 2)

        if self._model is not None and self._active_model_id == model_id:
            return 0.0

        if self._model is not None or self._tinyasr is not None:
            self._release_current_unlocked()

        t0 = time.perf_counter()
        self._model = load(model_id)
        self._active_model_id = model_id
        return round(time.perf_counter() - t0, 2)

    def switch_model(self, model_arg: str) -> tuple[str, float]:
        """Explicitly load or switch the active model."""
        model_id = self.resolve_model(model_arg)
        with self._lock:
            load_time = self._ensure_loaded_unlocked(model_id)
            return model_id, load_time

    def transcribe(
        self,
        audio_path: Path,
        model_arg: str,
        language: str = "zh",
        punctuation: bool = True,
        vad: bool = True,
        max_tokens: int = 512,
        vad_merge_gap_s: float | None = None,
        vad_max_chunk_s: float | None = None,
    ) -> dict[str, Any]:
        """Run thread-safe transcription on a 16kHz WAV/media file."""
        model_id = self.resolve_model(model_arg)
        with self._lock:
            load_time = self._ensure_loaded_unlocked(model_id)
            t1 = time.perf_counter()
            if model_id == TINYASR_MODEL_ID:
                tiny_lang = resolve_tinyasr_language(language)
                result = self._tinyasr.transcribe(str(audio_path), language=tiny_lang)
                infer_time = round(time.perf_counter() - t1, 2)
                segments = [
                    {
                        "text": seg.text,
                        "start": float(seg.start),
                        "end": float(seg.end),
                    }
                    for seg in (getattr(result, "segments", None) or [])
                ]
                return {
                    "model": model_id,
                    "language": getattr(result, "language", language) or language,
                    "text": getattr(result, "text", "") or "",
                    "segments": segments,
                    "load_time_s": load_time,
                    "infer_time_s": infer_time,
                    "generation_tps": 0.0,
                }

            gen_kwargs: dict[str, Any] = {
                "language": language,
                "punctuation": punctuation,
                "max_tokens": max_tokens,
            }
            if vad:
                gen_kwargs["vad"] = True
                if vad_merge_gap_s is not None:
                    gen_kwargs["vad_merge_gap_s"] = vad_merge_gap_s
                if vad_max_chunk_s is not None:
                    gen_kwargs["vad_max_chunk_s"] = vad_max_chunk_s

            result = self._model.generate(str(audio_path), **gen_kwargs)
            infer_time = round(time.perf_counter() - t1, 2)

            return {
                "model": model_id,
                "language": getattr(result, "language", language) or language,
                "text": result.text,
                "segments": getattr(result, "segments", None),
                "load_time_s": load_time,
                "infer_time_s": infer_time,
                "generation_tps": round(getattr(result, "generation_tps", 0.0), 2),
            }

    def transcribe_array(
        self,
        audio_array: Any,
        model_arg: str = "nano",
        language: str = "zh",
        punctuation: bool = True,
        max_tokens: int = 256,
    ) -> dict[str, Any]:
        """Run thread-safe transcription on a 16kHz float32 numpy array."""
        model_id = self.resolve_model(model_arg)
        with self._lock:
            load_time = self._ensure_loaded_unlocked(model_id)
            t1 = time.perf_counter()
            if model_id == TINYASR_MODEL_ID:
                tiny_lang = resolve_tinyasr_language(language)
                arr = np.asarray(audio_array, dtype=np.float32)
                result = self._tinyasr.transcribe(arr, language=tiny_lang)
                infer_time = round(time.perf_counter() - t1, 2)
                return {
                    "model": model_id,
                    "language": getattr(result, "language", language) or language,
                    "text": (getattr(result, "text", "") or "").strip(),
                    "load_time_s": load_time,
                    "infer_time_s": infer_time,
                }

            result = self._model.generate(
                audio_array,
                language=language,
                punctuation=punctuation,
                max_tokens=max_tokens,
                sample_rate=16000,
                vad=False,
            )
            infer_time = round(time.perf_counter() - t1, 2)
            return {
                "model": model_id,
                "language": getattr(result, "language", language) or language,
                "text": result.text.strip(),
                "load_time_s": load_time,
                "infer_time_s": infer_time,
            }
