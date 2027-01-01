"""Unit and integration tests for optional OpenAI-compatible SRT LLM proofreading."""

from __future__ import annotations

from pathlib import Path
import sys
from types import SimpleNamespace
from typing import Any

import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.services import srt_proofread_service as sps_mod
from app.services.srt_proofread_service import (
    SrtProofreadService,
    parse_srt_cues,
    render_srt_cues,
)

SAMPLE_SRT = """1
00:00:00,000 --> 00:00:03,500
歡迎收聽財經研發Podcast，嗯，今天是一千五百億。

2
00:00:03,500 --> 00:00:07,250
聯總會說通膨降穩了啦。
"""


class _FakeCompletions:
    def __init__(self, reply: str, recorder: list[dict[str, Any]]) -> None:
        self._reply = reply
        self._recorder = recorder

    async def create(self, **kwargs: Any) -> Any:
        self._recorder.append(kwargs)
        return SimpleNamespace(
            choices=[SimpleNamespace(message=SimpleNamespace(content=self._reply))]
        )


class _FakeClient:
    def __init__(self, base_url: str, api_key: str, reply: str, recorder: list[dict[str, Any]]) -> None:
        self.base_url = base_url
        self.api_key = api_key
        self.closed = False
        self.chat = SimpleNamespace(completions=_FakeCompletions(reply, recorder))

    async def close(self) -> None:
        self.closed = True


def test_is_configured_detection(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("MEETING_LLM_BASE_URL", raising=False)
    monkeypatch.delenv("MEETING_LLM_API_KEY", raising=False)

    # Fresh install (default OpenAI URL + empty key) -> unconfigured -> skip
    assert SrtProofreadService().is_configured is False

    # Custom local proxy (e.g. CLIProxyAPI / Ollama) without key -> configured
    assert SrtProofreadService(base_url="http://127.0.0.1:8317/v1", api_key="").is_configured is True

    # OpenAI URL with API key -> configured
    assert SrtProofreadService(api_key="sk-test").is_configured is True


def test_proofread_skips_when_unconfigured() -> None:
    svc = SrtProofreadService(base_url="https://api.openai.com/v1", api_key="")
    assert svc.proofread_srt(SAMPLE_SRT, language="zh") is None


def test_proofread_preserves_timestamps_and_falls_back_for_missing_cues(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, Any]] = []
    # Only cue 1 returned; cue 2 intentionally omitted to test safe fallback
    reply = "1|歡迎收聽財經M平方Podcast，今天是1500億。"
    clients: list[_FakeClient] = []

    def _factory(base_url: str, api_key: str) -> _FakeClient:
        c = _FakeClient(base_url, api_key, reply, calls)
        clients.append(c)
        return c

    monkeypatch.setattr(sps_mod, "AsyncOpenAI", _factory)

    svc = SrtProofreadService(
        base_url="http://127.0.0.1:8317/v1",
        api_key="",
        default_model="gpt-6.1-terra",
    )
    res = svc.proofread_srt(SAMPLE_SRT, language="zh")
    assert res is not None
    assert res["cues_count"] == 2
    assert res["llm_model"] == "gpt-6.1-terra"
    assert clients[0].closed is True
    assert clients[0].api_key == "no-key"

    orig_cues = parse_srt_cues(SAMPLE_SRT)
    new_cues = parse_srt_cues(res["srt_text"])
    assert len(new_cues) == len(orig_cues)
    # Timestamps and indices preserved verbatim
    assert [(i, ts) for i, ts, _ in new_cues] == [(i, ts) for i, ts, _ in orig_cues]
    assert new_cues[0][2] == "歡迎收聽財經M平方Podcast，今天是1500億。"
    # Cue 2 fell back to original text cleanly
    assert new_cues[1][2] == orig_cues[1][2]


def test_parse_and_render_srt_roundtrip() -> None:
    cues = parse_srt_cues(SAMPLE_SRT)
    assert len(cues) == 2
    assert render_srt_cues(cues) == SAMPLE_SRT


def test_proofread_transcript_raises_when_unconfigured() -> None:
    svc = SrtProofreadService(base_url="https://api.openai.com/v1", api_key="")
    with pytest.raises(RuntimeError):
        svc.proofread_transcript("測試逐字稿", language="zh")


def test_proofread_transcript_chunks_and_returns_markdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, Any]] = []
    clients: list[_FakeClient] = []

    def _factory(base_url: str, api_key: str) -> _FakeClient:
        c = _FakeClient(base_url, api_key, "## 小標\n\n潤稿後的文字。", calls)
        clients.append(c)
        return c

    monkeypatch.setattr(sps_mod, "AsyncOpenAI", _factory)

    svc = SrtProofreadService(
        base_url="http://127.0.0.1:8317/v1",
        api_key="",
        default_model="gpt-6.1-terra",
    )
    res = svc.proofread_transcript(
        "第一段。" * 80,
        title="測試講座",
        language="zh",
        target_lang="zh-TW",
        chunk_chars=200,
    )
    assert res["chunks_count"] >= 2
    assert res["llm_model"] == "gpt-6.1-terra"
    assert "## 小標" in res["text"]
    assert clients[0].closed is True
    assert "測試講座" in calls[0]["messages"][1]["content"]
    assert "zh-TW" in calls[0]["messages"][1]["content"]
