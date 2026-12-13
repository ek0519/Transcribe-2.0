"""Service for local MLX translation using PLaMo 3 Translate."""

from functools import lru_cache
import gc
import threading
import time
from typing import Any

import mlx.core as mx
from mlx_lm import generate, load
from mlx_lm.sample_utils import make_sampler
from opencc import OpenCC

from app.config import DEFAULT_TRANSLATE_MODEL, TRANSLATE_MODEL_ALIASES

LANG_CODE_MAP: dict[str, str] = {
    "zh": "zh-hant",
    "zh-tw": "zh-hant",
    "zh-hant": "zh-hant",
    "zh-cn": "zh-hans",
    "zh-hans": "zh-hans",
}


class TranslationService:
    """Lazy-loads PLaMo 3 Translate MLX and performs thread-safe translation."""

    def __init__(self, model_id: str = DEFAULT_TRANSLATE_MODEL) -> None:
        self.model_id = self.resolve_model_id(model_id)
        self._lock = threading.Lock()
        self._model: Any = None
        self._tokenizer: Any = None
        self._sampler = make_sampler(temp=0)
        self._cc = OpenCC("s2tw")
        self._cc_cached = lru_cache(maxsize=1024)(self._cc.convert)

    @staticmethod
    def resolve_model_id(model: str | None) -> str:
        if not model or not model.strip():
            return DEFAULT_TRANSLATE_MODEL
        key = model.strip()
        return TRANSLATE_MODEL_ALIASES.get(key.lower(), key)

    @staticmethod
    def normalize_target_lang(target_lang: str) -> str:
        key = target_lang.strip().lower()
        return LANG_CODE_MAP.get(key, key)

    def _ensure_loaded_unlocked(self, target_model_id: str | None = None) -> float:
        resolved = self.resolve_model_id(target_model_id) if target_model_id else self.model_id
        if self._model is not None and self._tokenizer is not None and self.model_id == resolved:
            return 0.0
        if self._model is not None:
            self._model = None
            self._tokenizer = None
            gc.collect()
            if hasattr(mx, "clear_cache"):
                mx.clear_cache()
        t0 = time.perf_counter()
        self._model, self._tokenizer = load(
            resolved,
            trust_remote_code=True,
            tokenizer_config={"trust_remote_code": True},
        )
        self.model_id = resolved
        return round(time.perf_counter() - t0, 2)

    def switch_model(self, model: str) -> tuple[str, float]:
        resolved = self.resolve_model_id(model)
        with self._lock:
            return self.model_id, self._ensure_loaded_unlocked(resolved)

    @staticmethod
    def _chunk_text(text: str, max_chars: int = 1200) -> list[str]:
        """Split text into chunks strictly <= max_chars (handles space-less CJK too)."""
        max_chars = max(1, int(max_chars))
        stripped = text.strip()
        if not stripped:
            return []
        if len(stripped) <= max_chars:
            return [stripped]

        chunks: list[str] = []
        current: list[str] = []
        cur_len = 0
        for token in stripped.replace("\n", "\n ").split(" "):
            if not token:
                continue
            if len(token) > max_chars:
                if current:
                    chunks.append(" ".join(current).strip())
                    current, cur_len = [], 0
                chunks.extend(
                    token[i : i + max_chars] for i in range(0, len(token), max_chars)
                )
            elif current and cur_len + len(token) + 1 > max_chars:
                chunks.append(" ".join(current).strip())
                current, cur_len = [token], len(token)
            else:
                cur_len += len(token) + (1 if current else 0)
                current.append(token)
        if current:
            chunks.append(" ".join(current).strip())
        return [c for c in chunks if c]

    def translate(
        self,
        text: str,
        target_lang: str,
        source_lang: str | None = None,
        model: str | None = None,
    ) -> dict[str, Any]:
        if not text.strip():
            return {
                "text": "",
                "target_lang": target_lang,
                "translate_time_s": 0.0,
                "translate_model": self.resolve_model_id(model) if model else self.model_id,
            }

        norm_target = self.normalize_target_lang(target_lang)
        norm_source = self.normalize_target_lang(source_lang) if source_lang else None

        with self._lock:
            self._ensure_loaded_unlocked(model)
            t0 = time.perf_counter()
            out_parts: list[str] = []
            for chunk in self._chunk_text(text):
                kwargs: dict[str, Any] = {
                    "target_lang": norm_target,
                    "add_generation_prompt": True,
                    "tokenize": False,
                }
                if norm_source:
                    kwargs["source_lang"] = norm_source
                prompt = self._tokenizer.apply_chat_template(
                    [{"role": "user", "content": chunk}],
                    **kwargs,
                )
                out_parts.append(
                    generate(
                        self._model,
                        self._tokenizer,
                        prompt=prompt,
                        max_tokens=2048,
                        sampler=self._sampler,
                    ).strip()
                )

            result_text = "\n".join(out_parts).strip()
            if norm_target == "zh-hant":
                result_text = self._cc_cached(result_text)

            return {
                "text": result_text,
                "target_lang": target_lang,
                "translate_time_s": round(time.perf_counter() - t0, 2),
                "translate_model": self.model_id,
            }
