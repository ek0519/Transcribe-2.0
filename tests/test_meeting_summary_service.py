"""Unit tests for MeetingSummaryService (no network calls)."""

from __future__ import annotations

from pathlib import Path
import sys
from types import SimpleNamespace
from typing import Any

import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.services import meeting_summary_service as mss_mod
from app.services.meeting_summary_service import (
    DEFAULT_BASE_URL,
    MAP_REDUCE_THRESHOLD,
    MeetingSummaryService,
)


def _write_prompt(path: Path, content: str) -> Path:
    path.write_text(content, encoding="utf-8")
    return path


class _FakeModelsAPI:
    def __init__(self, model_ids: list[str] | None = None, exc: Exception | None = None) -> None:
        self._model_ids = model_ids
        self._exc = exc

    async def list(self) -> Any:
        if self._exc is not None:
            raise self._exc
        return SimpleNamespace(
            data=[SimpleNamespace(id=mid) for mid in (self._model_ids or [])]
        )


class _FakeAsyncOpenAI:
    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        model_ids: list[str] | None = None,
        list_exc: Exception | None = None,
        recorder: list[dict[str, Any]] | None = None,
    ) -> None:
        self.base_url = base_url
        self.api_key = api_key
        self.models = _FakeModelsAPI(model_ids=model_ids, exc=list_exc)
        self.closed = False
        if recorder is not None:
            recorder.append({"base_url": base_url, "api_key": api_key, "client": self})

    async def close(self) -> None:
        self.closed = True


class TestMeetingSummaryServiceConfig:
    def test_defaults_and_optional_api_key(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        monkeypatch.delenv("MEETING_LLM_BASE_URL", raising=False)
        monkeypatch.delenv("MEETING_LLM_API_KEY", raising=False)
        monkeypatch.delenv("MEETING_LLM_MODEL", raising=False)
        monkeypatch.delenv("MEETING_PROMPT_PATH", raising=False)

        prompt_file = _write_prompt(tmp_path / "prompt.md", "Prompt v1")
        svc = MeetingSummaryService(prompt_path=prompt_file)

        assert svc.default_model == "gpt-6.1-terra"

        client_calls: list[dict[str, Any]] = []
        monkeypatch.setattr(
            mss_mod,
            "AsyncOpenAI",
            lambda base_url, api_key: _FakeAsyncOpenAI(
                base_url=base_url,
                api_key=api_key,
                model_ids=["gpt-6.1-terra"],
                recorder=client_calls,
            ),
        )

        res = svc.list_models()
        assert res == {
            "default_model": "gpt-6.1-terra",
            "models": ["gpt-6.1-terra"],
            "base_url": DEFAULT_BASE_URL,
        }
        # Empty api_key falls back to "no-key" for AsyncOpenAI and is never leaked.
        assert client_calls[0]["base_url"] == "https://api.openai.com/v1"
        assert client_calls[0]["api_key"] == "no-key"
        assert client_calls[0]["client"].closed is True
        assert "api_key" not in res


class TestListModels:
    def test_list_models_returns_deduped_ids_without_exposing_key(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        prompt_file = _write_prompt(tmp_path / "prompt.md", "Prompt")
        secret = "sk-super-secret-value"
        svc = MeetingSummaryService(
            base_url="http://127.0.0.1:8317/v1/",
            api_key=secret,
            default_model="gpt-6.1-terra",
            prompt_path=prompt_file,
        )

        recorded: list[dict[str, Any]] = []
        monkeypatch.setattr(
            mss_mod,
            "AsyncOpenAI",
            lambda base_url, api_key: _FakeAsyncOpenAI(
                base_url=base_url,
                api_key=api_key,
                model_ids=["gpt-6.1-terra", "claude-sonnet", "gpt-6.1-terra", ""],
                recorder=recorded,
            ),
        )

        res = svc.list_models()
        assert res == {
            "default_model": "gpt-6.1-terra",
            "models": ["gpt-6.1-terra", "claude-sonnet"],
            "base_url": "http://127.0.0.1:8317/v1",
        }
        assert recorded[0]["api_key"] == secret
        assert secret not in str(res)

    def test_list_models_fallback_on_upstream_error_and_empty_list(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        prompt_file = _write_prompt(tmp_path / "prompt.md", "Prompt")
        svc = MeetingSummaryService(
            base_url="http://127.0.0.1:8317/v1",
            api_key="secret-token",
            default_model="custom-default-model",
            prompt_path=prompt_file,
        )

        monkeypatch.setattr(
            mss_mod,
            "AsyncOpenAI",
            lambda base_url, api_key: _FakeAsyncOpenAI(
                base_url=base_url,
                api_key=api_key,
                list_exc=ConnectionError("upstream offline"),
            ),
        )
        res_err = svc.list_models()
        assert res_err == {
            "default_model": "custom-default-model",
            "models": ["custom-default-model"],
            "base_url": "http://127.0.0.1:8317/v1",
        }
        assert "secret-token" not in str(res_err)

        monkeypatch.setattr(
            mss_mod,
            "AsyncOpenAI",
            lambda base_url, api_key: _FakeAsyncOpenAI(
                base_url=base_url,
                api_key=api_key,
                model_ids=[],
            ),
        )
        res_empty = svc.list_models()
        assert res_empty["models"] == ["custom-default-model"]


class TestSummarizeAndPromptReload:
    def test_custom_prompt_path_takes_priority_and_falls_back_dynamically(
        self, tmp_path: Path
    ) -> None:
        builtin_prompt = _write_prompt(tmp_path / "builtin.md", "BUILTIN PROMPT")
        custom_prompt = tmp_path / "prompts" / "meeting_summary.md"

        svc = MeetingSummaryService(
            prompt_path=builtin_prompt,
            custom_prompt_path=custom_prompt,
        )

        # Without custom file, falls back to built-in prompt
        assert svc._load_system_prompt() == "BUILTIN PROMPT"

        # Creating custom file overrides built-in dynamically
        custom_prompt.parent.mkdir(parents=True, exist_ok=True)
        _write_prompt(custom_prompt, "CUSTOM USER PROMPT")
        assert svc._load_system_prompt() == "CUSTOM USER PROMPT"

        # Removing custom file falls back to built-in again
        custom_prompt.unlink()
        assert svc._load_system_prompt() == "BUILTIN PROMPT"

    def test_dynamic_prompt_reload_and_single_stage_summarize(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        prompt_file = _write_prompt(tmp_path / "meeting_summary.md", "SYSTEM PROMPT V1")
        svc = MeetingSummaryService(
            base_url="http://127.0.0.1:8317/v1",
            api_key="",
            default_model="gpt-6.1-terra",
            prompt_path=prompt_file,
        )

        client_calls: list[dict[str, Any]] = []
        monkeypatch.setattr(
            mss_mod,
            "AsyncOpenAI",
            lambda base_url, api_key: _FakeAsyncOpenAI(
                base_url=base_url,
                api_key=api_key,
                recorder=client_calls,
            ),
        )

        runner_calls: list[dict[str, Any]] = []

        async def _fake_run(agent: Any, user_input: str, **kwargs: Any) -> Any:
            runner_calls.append(
                {
                    "agent_name": agent.name,
                    "instructions": agent.instructions,
                    "model_name": agent.model.model,
                    "input": user_input,
                }
            )
            return SimpleNamespace(final_output=f"## 1. 會議資訊\nMock summary ({len(runner_calls)})")

        monkeypatch.setattr(mss_mod.Runner, "run", _fake_run)

        first = svc.summarize(
            "討論下週 Q2 上線時程與測試計畫。",
            title="Q2 上線檢討",
            meeting_time="2026-04-12 10:00",
            meeting_id="mtg-001",
            asr_model="2b",
            language="zh",
        )
        assert first["llm_model"] == "gpt-6.1-terra"
        assert first["summary_md"].startswith("## 1. 會議資訊")
        assert isinstance(first["summarize_time_s"], float)
        assert len(runner_calls) == 1
        assert "SYSTEM PROMPT V1" in runner_calls[0]["instructions"]
        assert "Q2 上線檢討" in runner_calls[0]["input"]
        assert client_calls[0]["api_key"] == "no-key"
        assert client_calls[0]["client"].closed is True

        # Edit prompt file on disk without recreating MeetingSummaryService
        _write_prompt(prompt_file, "SYSTEM PROMPT V2 - UPDATED")
        second = svc.summarize(
            "確認 API 規格。",
            title="API Sync",
            meeting_time="2026-04-12 11:00",
            meeting_id="mtg-002",
            asr_model="nano",
            language="en",
            llm_model="override-model",
            custom_instructions="請特別條列風險項目",
        )
        assert second["llm_model"] == "override-model"
        assert len(runner_calls) == 2
        assert "SYSTEM PROMPT V2 - UPDATED" in runner_calls[1]["instructions"]
        assert "請特別條列風險項目" in runner_calls[1]["instructions"]
        assert runner_calls[1]["model_name"] == "override-model"

    def test_empty_transcript_and_missing_prompt_raise(self, tmp_path: Path) -> None:
        missing_prompt = tmp_path / "missing.md"
        svc_missing = MeetingSummaryService(prompt_path=missing_prompt)
        with pytest.raises(FileNotFoundError):
            svc_missing.summarize(
                "Some content",
                title="T",
                meeting_time="2026-04-12",
                meeting_id="m1",
                asr_model="2b",
                language="zh",
            )

        prompt_file = _write_prompt(tmp_path / "prompt.md", "Prompt")
        svc = MeetingSummaryService(prompt_path=prompt_file)
        with pytest.raises(ValueError, match="empty"):
            svc.summarize(
                "   \n  ",
                title="T",
                meeting_time="2026-04-12",
                meeting_id="m1",
                asr_model="2b",
                language="zh",
            )


class TestMapReduceLongTranscript:
    def test_split_transcript_respects_boundaries_and_max_chars(self) -> None:
        para = "這是一段討論系統架構與效能測試的逐字稿。" * 25
        long_text = "\n\n".join([para for _ in range(10)])
        chunks = MeetingSummaryService.split_transcript(long_text, max_chars=1200)
        assert len(chunks) >= 2
        assert all(len(c) <= 1200 for c in chunks)

        # Unpunctuated single block still splits cleanly under max_chars
        solid = "x" * 2500
        solid_chunks = MeetingSummaryService.split_transcript(solid, max_chars=1000)
        assert [len(c) for c in solid_chunks] == [1000, 1000, 500]

    def test_two_stage_map_reduce_triggered_above_30000_chars(
        self, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
    ) -> None:
        prompt_file = _write_prompt(tmp_path / "meeting_summary.md", "FINAL REDUCE PROMPT")
        svc = MeetingSummaryService(
            base_url="http://127.0.0.1:8317/v1",
            api_key="test-key",
            default_model="gpt-6.1-terra",
            prompt_path=prompt_file,
        )

        monkeypatch.setattr(
            mss_mod,
            "AsyncOpenAI",
            lambda base_url, api_key: _FakeAsyncOpenAI(base_url=base_url, api_key=api_key),
        )

        # Build a transcript strictly > 30,000 characters across multiple paragraphs.
        sentence = "我們今天討論了資料庫索引優化、快取失效策略與 Kubernetes 滾動更新流程。"
        paragraph = sentence * 20
        long_transcript = "\n\n".join([f"[段落 {i}] {paragraph}" for i in range(60)])
        assert len(long_transcript) > MAP_REDUCE_THRESHOLD

        expected_chunks = MeetingSummaryService.split_transcript(long_transcript)
        assert len(expected_chunks) >= 2

        calls: list[dict[str, Any]] = []

        async def _fake_run(agent: Any, user_input: str, **kwargs: Any) -> Any:
            idx = len(calls) + 1
            calls.append(
                {
                    "agent_name": agent.name,
                    "instructions": agent.instructions,
                    "input": user_input,
                }
            )
            if agent.name == "MeetingChunkMapperAgent":
                return SimpleNamespace(final_output=f"MAP_PART_{idx}")
            return SimpleNamespace(final_output="## 1. 會議資訊\nFINAL_REDUCE_SUMMARY")

        monkeypatch.setattr(mss_mod.Runner, "run", _fake_run)

        result = svc.summarize(
            long_transcript,
            title="架構長會議",
            meeting_time="2026-04-12 14:00",
            meeting_id="mtg-long",
            asr_model="2b",
            language="zh",
            custom_instructions="保留所有效能數據",
        )

        assert result["summary_md"] == "## 1. 會議資訊\nFINAL_REDUCE_SUMMARY"
        assert result["llm_model"] == "gpt-6.1-terra"
        # N map calls + 1 reduce call
        assert len(calls) == len(expected_chunks) + 1
        map_calls = calls[:-1]
        reduce_call = calls[-1]

        assert all(c["agent_name"] == "MeetingChunkMapperAgent" for c in map_calls)
        assert reduce_call["agent_name"] == "MeetingSummaryReduceAgent"
        assert "FINAL REDUCE PROMPT" in reduce_call["instructions"]
        assert "保留所有效能數據" in reduce_call["instructions"]
        for i in range(1, len(expected_chunks) + 1):
            assert f"MAP_PART_{i}" in reduce_call["input"]
