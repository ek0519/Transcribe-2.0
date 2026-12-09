"""Service for local MLX translation using PLaMo 3 Translate."""

import threading
import time
from typing import Any

from mlx_lm import generate, load
from mlx_lm.sample_utils import make_sampler
from opencc import OpenCC

from app.config import DEFAULT_TRANSLATE_MODEL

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
        self.model_id = model_id
        self._lock = threading.Lock()
        self._model: Any = None
        self._tokenizer: Any = None
        self._sampler = make_sampler(temp=0)
        self._cc = OpenCC("s2tw")

    @staticmethod
    def normalize_target_lang(target_lang: str) -> str:
        """Map user-facing language codes to PLaMo 3 lowercase codes."""
        key = target_lang.strip().lower()
        return LANG_CODE_MAP.get(key, key)

    def _ensure_loaded_unlocked(self) -> float:
        if self._model is not None and self._tokenizer is not None:
            return 0.0
        t0 = time.perf_counter()
        self._model, self._tokenizer = load(
            self.model_id,
            trust_remote_code=True,
            tokenizer_config={"trust_remote_code": True},
        )
        return round(time.perf_counter() - t0, 2)

    @staticmethod
    def _chunk_text(text: str, max_chars: int = 1200) -> list[str]:
        """Split long transcripts into manageable chunks at sentence/newline boundaries."""
        if len(text) <= max_chars:
            return [text]
        chunks: list[str] = []
        current: list[str] = []
        cur_len = 0
        for part in text.replace("\n", "\n ").split(" "):
            if cur_len + len(part) + 1 > max_chars and current:
                chunks.append(" ".join(current).strip())
                current = [part]
                cur_len = len(part)
            else:
                current.append(part)
                cur_len += len(part) + 1
        if current:
            chunks.append(" ".join(current).strip())
        return [c for c in chunks if c]

    def translate(
        self,
        text: str,
        target_lang: str,
        source_lang: str | None = None,
    ) -> dict[str, Any]:
        """Translate text into target_lang and return translated text with timing."""
        if not text.strip():
            return {"text": "", "target_lang": target_lang, "translate_time_s": 0.0}

        norm_target = self.normalize_target_lang(target_lang)
        norm_source = self.normalize_target_lang(source_lang) if source_lang else None

        with self._lock:
            self._ensure_loaded_unlocked()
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
                translated = generate(
                    self._model,
                    self._tokenizer,
                    prompt=prompt,
                    max_tokens=2048,
                    sampler=self._sampler,
                )
                out_parts.append(translated.strip())

            result_text = "\n".join(out_parts).strip()
            if norm_target == "zh-hant":
                result_text = self._cc.convert(result_text)

            return {
                "text": result_text,
                "target_lang": target_lang,
                "translate_time_s": round(time.perf_counter() - t0, 2),
            }
