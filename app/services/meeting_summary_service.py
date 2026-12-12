"""Service for summarizing meeting transcripts using openai-agents."""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
import inspect
import logging
import os
from pathlib import Path
import re
import time
from typing import Any

from agents import Agent, OpenAIChatCompletionsModel, Runner, set_tracing_disabled
from openai import AsyncOpenAI

logger = logging.getLogger(__name__)

# Disable OpenAI platform tracing by default so custom OpenAI-compatible
# endpoints work without requiring an OpenAI platform tracing API key.
set_tracing_disabled(True)

DEFAULT_BASE_URL = "https://api.openai.com/v1"
DEFAULT_LLM_MODEL = "gpt-6.1-terra"
CUSTOM_PROMPT_PATH = (
    Path(__file__).resolve().parent.parent.parent / "prompts" / "meeting_summary.md"
)
BUILTIN_PROMPT_PATH = (
    Path(__file__).resolve().parent.parent / "prompts" / "meeting_summary.md"
)

MAP_REDUCE_THRESHOLD = 30_000
MAP_CHUNK_SIZE = 18_000

_MAP_SYSTEM_INSTRUCTIONS = """你是一位專業的會議記錄分析助理。你正在執行長篇會議逐字稿「分段摘要（Map）」階段。
請仔細閱讀這一段逐字稿，完整提取所有重要資訊，以繁體中文（保留英文專有名詞、技術詞彙、數據與人名）整理為結構化分段筆記，包含：
1. 本段涵蓋的主要議題與討論脈絡
2. 重要觀點、數據、技術細節與風險
3. 明確提到的決議或共識
4. 提及的待辦事項（含負責人、期限，若無明確提到請標註「待確認」）
5. 尚未解決的問題（Open Questions）

嚴禁捏造逐字稿未提及的內容，並盡量保留細節以便後續彙整成完整會議記錄。"""


def _run_coro(coro_factory: Any) -> Any:
    """Execute an async coroutine factory synchronously, even inside a running loop."""
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(coro_factory())

    with ThreadPoolExecutor(max_workers=1) as pool:
        return pool.submit(lambda: asyncio.run(coro_factory())).result()


async def _close_client(client: Any) -> None:
    """Close an AsyncOpenAI (or stub) client safely."""
    close_fn = getattr(client, "close", None)
    if callable(close_fn):
        maybe_coro = close_fn()
        if inspect.isawaitable(maybe_coro):
            await maybe_coro


class MeetingSummaryService:
    """Generates structured 5-section meeting notes via an OpenAI-compatible LLM."""

    def __init__(
        self,
        base_url: str | None = None,
        api_key: str | None = None,
        default_model: str | None = None,
        prompt_path: Path | None = None,
        custom_prompt_path: Path | None = None,
    ) -> None:
        raw_base_url = (
            base_url
            if base_url is not None
            else os.getenv("MEETING_LLM_BASE_URL", DEFAULT_BASE_URL)
        )
        cleaned_base_url = (raw_base_url or "").strip().rstrip("/")
        self._base_url = cleaned_base_url or DEFAULT_BASE_URL

        raw_api_key = (
            api_key
            if api_key is not None
            else os.getenv("MEETING_LLM_API_KEY", "")
        )
        self._api_key = (raw_api_key or "").strip()

        raw_model = (
            default_model
            if default_model is not None
            else os.getenv("MEETING_LLM_MODEL", DEFAULT_LLM_MODEL)
        )
        self._default_model = (raw_model or "").strip() or DEFAULT_LLM_MODEL

        self._prompt_path = (
            Path(prompt_path) if prompt_path is not None else BUILTIN_PROMPT_PATH
        )
        if custom_prompt_path is not None:
            self._custom_prompt_path: Path | None = Path(custom_prompt_path)
        elif prompt_path is not None:
            self._custom_prompt_path = None
        else:
            self._custom_prompt_path = CUSTOM_PROMPT_PATH

    @property
    def default_model(self) -> str:
        """Return the default LLM model name."""
        return self._default_model

    def _build_client(self) -> AsyncOpenAI:
        return AsyncOpenAI(
            base_url=self._base_url,
            api_key=self._api_key or "no-key",
        )

    def _resolve_prompt_path(self) -> Path:
        """Prefer user custom prompts/meeting_summary.md when present, else built-in default."""
        if self._custom_prompt_path is not None and self._custom_prompt_path.is_file():
            return self._custom_prompt_path
        return self._prompt_path

    def _load_system_prompt(self) -> str:
        path = self._resolve_prompt_path()
        if not path.exists():
            raise FileNotFoundError(
                f"Meeting summary prompt file not found: {path}"
            )
        prompt = path.read_text(encoding="utf-8").strip()
        if not prompt:
            raise ValueError(
                f"Meeting summary prompt file is empty: {path}"
            )
        return prompt

    @staticmethod
    def _split_long_block(block: str, max_chars: int) -> list[str]:
        """Split an oversized paragraph at sentence boundaries or hard limits."""
        if len(block) <= max_chars:
            return [block]

        sentences = [
            s.strip()
            for s in re.split(r"(?<=[。！？.!?;；])\s*", block)
            if s.strip()
        ]
        if len(sentences) <= 1:
            return [block[i : i + max_chars] for i in range(0, len(block), max_chars)]

        chunks: list[str] = []
        buf = ""
        for sent in sentences:
            if len(sent) > max_chars:
                if buf:
                    chunks.append(buf)
                    buf = ""
                chunks.extend(
                    sent[i : i + max_chars] for i in range(0, len(sent), max_chars)
                )
            elif not buf:
                buf = sent
            elif len(buf) + 1 + len(sent) <= max_chars:
                buf = f"{buf} {sent}"
            else:
                chunks.append(buf)
                buf = sent
        if buf:
            chunks.append(buf)
        return chunks

    @classmethod
    def split_transcript(
        cls,
        transcript: str,
        max_chars: int = MAP_CHUNK_SIZE,
    ) -> list[str]:
        """Split a long transcript at paragraph and sentence boundaries."""
        cleaned = transcript.strip()
        if not cleaned:
            return []
        if len(cleaned) <= max_chars:
            return [cleaned]

        paragraphs = [p.strip() for p in re.split(r"\n{2,}|\n", cleaned) if p.strip()]
        units: list[str] = []
        for para in paragraphs:
            units.extend(cls._split_long_block(para, max_chars))

        chunks: list[str] = []
        buf = ""
        for unit in units:
            if not buf:
                buf = unit
            elif len(buf) + 2 + len(unit) <= max_chars:
                buf = f"{buf}\n\n{unit}"
            else:
                chunks.append(buf)
                buf = unit
        if buf:
            chunks.append(buf)
        return chunks

    def list_models(self) -> dict[str, Any]:
        """Query the upstream /models endpoint, falling back to [default_model]."""

        async def _fetch() -> list[str]:
            client = self._build_client()
            try:
                page = await asyncio.wait_for(client.models.list(), timeout=10.0)
                data = getattr(page, "data", None) or []
                seen: set[str] = set()
                ids: list[str] = []
                for item in data:
                    model_id = str(getattr(item, "id", "") or "").strip()
                    if model_id and model_id not in seen:
                        seen.add(model_id)
                        ids.append(model_id)
                return ids
            finally:
                await _close_client(client)

        models: list[str]
        try:
            models = _run_coro(_fetch)
        except Exception as exc:
            logger.warning(
                "Failed to fetch LLM models from %s (%s); falling back to default model.",
                self._base_url,
                type(exc).__name__,
            )
            models = [self._default_model]

        if not models:
            models = [self._default_model]

        return {
            "default_model": self._default_model,
            "models": models,
            "base_url": self._base_url,
        }

    @staticmethod
    def _format_metadata_header(
        *,
        title: str,
        meeting_time: str,
        meeting_id: str,
        asr_model: str,
        language: str,
        custom_instructions: str | None,
    ) -> str:
        lines = [
            f"- 會議標題：{title.strip() or '未命名會議'}",
            f"- 會議時間：{meeting_time.strip() or '未提供'}",
            f"- 會議 ID：{meeting_id}",
            f"- ASR 模型：{asr_model}",
            f"- 主要語言：{language}",
        ]
        if custom_instructions and custom_instructions.strip():
            lines.append(f"- 額外指示：{custom_instructions.strip()}")
        return "\n".join(lines)

    def summarize(
        self,
        transcript: str,
        *,
        title: str,
        meeting_time: str,
        meeting_id: str,
        asr_model: str,
        language: str,
        llm_model: str | None = None,
        custom_instructions: str | None = None,
    ) -> dict[str, Any]:
        """Summarize a meeting transcript into a 5-section Markdown report."""
        cleaned_transcript = transcript.strip()
        if not cleaned_transcript:
            raise ValueError("Cannot summarize an empty transcript.")

        # Re-read the standalone system prompt file dynamically on every call.
        system_prompt = self._load_system_prompt()
        if custom_instructions and custom_instructions.strip():
            system_prompt = (
                f"{system_prompt}\n\n"
                f"## 使用者額外指示\n{custom_instructions.strip()}"
            )

        chosen_model = (llm_model or "").strip() or self._default_model
        metadata_block = self._format_metadata_header(
            title=title,
            meeting_time=meeting_time,
            meeting_id=meeting_id,
            asr_model=asr_model,
            language=language,
            custom_instructions=custom_instructions,
        )

        async def _execute() -> str:
            set_tracing_disabled(True)
            client = self._build_client()
            try:
                model_adapter = OpenAIChatCompletionsModel(
                    model=chosen_model,
                    openai_client=client,
                )

                if len(cleaned_transcript) <= MAP_REDUCE_THRESHOLD:
                    agent = Agent(
                        name="MeetingSummaryAgent",
                        instructions=system_prompt,
                        model=model_adapter,
                    )
                    user_input = (
                        f"## 會議中繼資料\n{metadata_block}\n\n"
                        f"## 會議逐字稿\n{cleaned_transcript}"
                    )
                    result = await Runner.run(agent, user_input)
                    return str(getattr(result, "final_output", "") or "").strip()

                # Two-stage map-reduce for transcripts exceeding 30,000 characters.
                chunks = self.split_transcript(cleaned_transcript, max_chars=MAP_CHUNK_SIZE)
                map_agent = Agent(
                    name="MeetingChunkMapperAgent",
                    instructions=_MAP_SYSTEM_INSTRUCTIONS,
                    model=model_adapter,
                )
                total_chunks = len(chunks)
                part_summaries: list[str] = []
                for idx, chunk in enumerate(chunks, start=1):
                    map_input = (
                        f"## 會議中繼資料\n{metadata_block}\n\n"
                        f"## 逐字稿分段（第 {idx} / {total_chunks} 段）\n{chunk}"
                    )
                    map_result = await Runner.run(map_agent, map_input)
                    part_text = str(getattr(map_result, "final_output", "") or "").strip()
                    if part_text:
                        part_summaries.append(
                            f"### 第 {idx} / {total_chunks} 段摘要\n{part_text}"
                        )

                if not part_summaries:
                    raise RuntimeError("Map stage produced no segment summaries.")

                reduce_agent = Agent(
                    name="MeetingSummaryReduceAgent",
                    instructions=system_prompt,
                    model=model_adapter,
                )
                reduce_input = (
                    f"## 會議中繼資料\n{metadata_block}\n\n"
                    "以下為長篇會議逐字稿各分段的詳細整理，請將其去重、連貫並彙整成最終的五段式完整會議記錄：\n\n"
                    + "\n\n".join(part_summaries)
                )
                reduce_result = await Runner.run(reduce_agent, reduce_input)
                return str(getattr(reduce_result, "final_output", "") or "").strip()
            finally:
                await _close_client(client)

        t0 = time.perf_counter()
        summary_md = _run_coro(_execute)
        if not summary_md:
            raise RuntimeError("LLM returned an empty meeting summary.")

        return {
            "summary_md": summary_md,
            "llm_model": chosen_model,
            "summarize_time_s": round(time.perf_counter() - t0, 2),
        }
