"""Optional OpenAI-compatible LLM proofreading service for generated .srt files."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import inspect
import logging
import os
import re
import time
from typing import Any

from openai import AsyncOpenAI

from app.services.meeting_summary_service import DEFAULT_BASE_URL, DEFAULT_LLM_MODEL

logger = logging.getLogger(__name__)

_SRT_TS_RE = re.compile(r"^\d{2,}:\d{2}:\d{2},\d{3}\s*-->\s*\d{2,}:\d{2}:\d{2},\d{3}$")
_LINE_RE = re.compile(r"^\s*(\d+)\s*\|\s*(.+?)\s*$")

_PROOFREAD_SYSTEM_PROMPT = """你是一位專業的字幕校對員。請校對以下帶有編號的字幕行（格式：`編號|字幕文字`）：
1. 去除口語贅詞與結巴（如 呃、嗯、哎、欸、啊、哦、喔、啦、嘛、對對對 等），保留自然語意。
2. 將口語中文數字與百分比轉為阿拉伯數字（如 一千五百億→1500億、十二月三號→12月3號、三趴→3%）。
3. 依據上下文修正同音錯字、品牌與專有名詞，繁體中文請使用台灣慣用詞。
4. 嚴格保持每一行的編號不變，不可合併、拆分或刪除任何一行。
5. 只輸出校對後的 `編號|字幕文字` 清單，不要加上任何解釋或額外文字。"""


def _run_coro(coro_factory: Any) -> Any:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro_factory())
    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(lambda: asyncio.run(coro_factory())).result()


async def _close_client(client: Any) -> None:
    close_fn = getattr(client, "close", None)
    if callable(close_fn):
        res = close_fn()
        if inspect.isawaitable(res):
            await res


def parse_srt_cues(srt_text: str) -> list[tuple[int, str, str]]:
    """Parse SRT text into [(index, timestamp_line, text), ...] preserving timestamps verbatim."""
    cues: list[tuple[int, str, str]] = []
    for block in re.split(r"\r?\n\r?\n", srt_text.strip()):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if len(lines) < 3 or not lines[0].isdigit() or not _SRT_TS_RE.match(lines[1]):
            continue
        cues.append((int(lines[0]), lines[1], " ".join(lines[2:])))
    return cues


def render_srt_cues(cues: list[tuple[int, str, str]]) -> str:
    if not cues:
        return ""
    return "\n\n".join(f"{idx}\n{ts}\n{text}" for idx, ts, text in cues) + "\n"


class SrtProofreadService:
    """Proofreads SRT cues via an OpenAI-compatible LLM when configured; skips otherwise."""

    def __init__(
        self,
        base_url: str | None = None,
        api_key: str | None = None,
        default_model: str | None = None,
        batch_size: int = 60,
    ) -> None:
        raw_base = base_url if base_url is not None else os.getenv("MEETING_LLM_BASE_URL", "")
        self._base_url = (raw_base or "").strip().rstrip("/") or DEFAULT_BASE_URL
        raw_key = api_key if api_key is not None else os.getenv("MEETING_LLM_API_KEY", "")
        self._api_key = (raw_key or "").strip()
        raw_model = default_model if default_model is not None else os.getenv("MEETING_LLM_MODEL", "")
        self._default_model = (raw_model or "").strip() or DEFAULT_LLM_MODEL
        self._batch_size = max(1, int(batch_size))

    @property
    def is_configured(self) -> bool:
        """True when an API key is provided OR a custom OpenAI-compatible base_url is set."""
        return bool(self._api_key) or (self._base_url != DEFAULT_BASE_URL)

    def _build_client(self) -> AsyncOpenAI:
        return AsyncOpenAI(
            base_url=self._base_url,
            api_key=self._api_key or "no-key",
        )

    async def _proofread_batch(
        self,
        client: Any,
        batch: list[tuple[int, str, str]],
        model_name: str,
        language: str,
    ) -> dict[int, str]:
        user_content = (
            f"語言: {language}\n\n"
            + "\n".join(f"{idx}|{text}" for idx, _, text in batch)
        )
        resp = await client.chat.completions.create(
            model=model_name,
            temperature=0,
            messages=[
                {"role": "system", "content": _PROOFREAD_SYSTEM_PROMPT},
                {"role": "user", "content": user_content},
            ],
        )
        raw_out = (resp.choices[0].message.content or "").strip()
        updates: dict[int, str] = {}
        for line in raw_out.splitlines():
            m = _LINE_RE.match(line)
            if m:
                updates[int(m.group(1))] = m.group(2).strip()
        return updates

    def proofread_srt(
        self,
        srt_text: str,
        *,
        language: str = "zh",
        llm_model: str | None = None,
    ) -> dict[str, Any] | None:
        """Proofread SRT text if OpenAI-compatible LLM is configured; return None when skipped."""
        if not self.is_configured:
            return None
        cues = parse_srt_cues(srt_text)
        if not cues:
            return None

        model_name = (llm_model or "").strip() or self._default_model

        async def _run() -> dict[str, Any]:
            t0 = time.perf_counter()
            client = self._build_client()
            try:
                corrected: dict[int, str] = {}
                for i in range(0, len(cues), self._batch_size):
                    batch = cues[i : i + self._batch_size]
                    corrected.update(
                        await self._proofread_batch(client, batch, model_name, language)
                    )
                merged = [
                    (idx, ts, corrected.get(idx) or orig_text)
                    for idx, ts, orig_text in cues
                ]
                return {
                    "srt_text": render_srt_cues(merged),
                    "proofread_time_s": round(time.perf_counter() - t0, 2),
                    "llm_model": model_name,
                    "cues_count": len(merged),
                }
            finally:
                await _close_client(client)

        return _run_coro(_run)
