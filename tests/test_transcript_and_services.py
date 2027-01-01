"""Isolated unit tests for backend services (no network calls, no MLX GPU loads)."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
import sys
from typing import Any
from unittest.mock import MagicMock

import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.config import MODEL_ALIASES
from app.services.download_service import sanitize_filename
from app.services.model_service import ModelService
from app.services.obs_stream_service import ObsStreamService
from app.services.subtitle_broadcaster import SubtitleBroadcaster
from app.services.transcript_service import TranscriptService


# ---------------------------------------------------------------------------
# TranscriptService
# ---------------------------------------------------------------------------


class TestTranscriptService:
    def test_convert_text_s2tw_traditional_chinese(self, tmp_path: Path) -> None:
        svc = TranscriptService(output_dir=tmp_path)
        assert svc.convert_text("简体中文语音转文字测试", language="zh", traditional_chinese=True) == "簡體中文語音轉文字測試"
        # Case-insensitive and regional zh tags should also convert
        assert svc.convert_text("简体中文", language="ZH-CN", traditional_chinese=True) == "簡體中文"

    def test_convert_text_simplified_and_non_chinese_unchanged(self, tmp_path: Path) -> None:
        svc = TranscriptService(output_dir=tmp_path)
        assert svc.convert_text("简体中文语音转文字", language="zh", traditional_chinese=False) == "简体中文语音转文字"
        assert svc.convert_text("Hello, world!", language="en", traditional_chinese=True) == "Hello, world!"
        assert svc.convert_text("简体中文", language="en", traditional_chinese=True) == "简体中文"

    def test_postprocess_and_save_traditional_chinese(self, tmp_path: Path) -> None:
        svc = TranscriptService(output_dir=tmp_path)
        payload: dict[str, Any] = {
            "text": "  简体中文测试。  ",
            "segments": [
                {"text": "第一段简体", "start": 0.0, "end": 1.5},
                {"text": "第二段语音", "start": 1.5, "end": 3.0},
            ],
        }
        txt_path, json_path, updated = svc.postprocess_and_save(
            stem="sample_zh",
            payload=payload,
            language="zh",
            traditional_chinese=True,
        )

        assert txt_path == tmp_path / "sample_zh.txt"
        assert json_path == tmp_path / "sample_zh.json"
        assert txt_path.read_text(encoding="utf-8") == "簡體中文測試。\n"

        saved_json = json.loads(json_path.read_text(encoding="utf-8"))
        assert saved_json["text"].strip() == "簡體中文測試。"
        assert [seg["text"] for seg in saved_json["segments"]] == ["第一段簡體", "第二段語音"]
        assert updated is payload

    def test_postprocess_and_save_simplified_preserved(self, tmp_path: Path) -> None:
        svc = TranscriptService(output_dir=tmp_path)
        payload: dict[str, Any] = {
            "text": "简体中文保留",
            "segments": [{"text": "简体片段", "start": 0.0, "end": 1.0}],
        }
        txt_path, json_path, _ = svc.postprocess_and_save(
            stem="sample_simp",
            payload=payload,
            language="zh",
            traditional_chinese=False,
        )

        assert txt_path.read_text(encoding="utf-8") == "简体中文保留\n"
        saved_json = json.loads(json_path.read_text(encoding="utf-8"))
        assert saved_json["segments"][0]["text"] == "简体片段"

    @pytest.mark.parametrize(
        ("seconds", "expected"),
        [
            (0.0, "00:00:00,000"),
            (-2.5, "00:00:00,000"),
            (1.234, "00:00:01,234"),
            (65.5, "00:01:05,500"),
            (3661.999, "01:01:01,999"),
            (0.9996, "00:00:01,000"),
        ],
    )
    def test_format_srt_timestamp(self, seconds: float, expected: str) -> None:
        assert TranscriptService.format_srt_timestamp(seconds) == expected

    def test_split_segment_for_srt_edge_cases(self) -> None:
        assert TranscriptService.split_segment_for_srt("   ", 0.0, 5.0) == []
        assert TranscriptService.split_segment_for_srt("Short line", 1.0, 3.0, max_chars=42) == [
            {"text": "Short line", "start": 1.0, "end": 3.0}
        ]
        # Zero or negative duration returns single cue without splitting
        long_text = "A" * 100
        assert TranscriptService.split_segment_for_srt(long_text, 5.0, 5.0, max_chars=20) == [
            {"text": long_text, "start": 5.0, "end": 5.0}
        ]

    def test_split_segment_for_srt_cjk_no_extra_space_and_proportional_timestamps(self) -> None:
        text = "你好，世界。歡迎使用語音轉文字，這是字幕測試！"
        cues = TranscriptService.split_segment_for_srt(text, start=0.0, end=10.0, max_chars=12)

        assert len(cues) >= 2
        # Adjacent CJK clauses merged into the same cue must not insert spaces
        for cue in cues:
            assert " " not in cue["text"]
        assert "".join(c["text"] for c in cues) == text

        # Proportional and contiguous timestamps
        assert cues[0]["start"] == pytest.approx(0.0)
        assert cues[-1]["end"] == pytest.approx(10.0)
        total_chars = sum(len(c["text"]) for c in cues)
        for i, cue in enumerate(cues):
            expected_dur = 10.0 * (len(cue["text"]) / total_chars)
            assert (cue["end"] - cue["start"]) == pytest.approx(expected_dur)
            if i > 0:
                assert cue["start"] == pytest.approx(cues[i - 1]["end"])

    def test_split_segment_for_srt_english_spacing_and_proportional_timestamps(self) -> None:
        text = "Hello world. How are you? This is a longer English subtitle test, indeed."
        cues = TranscriptService.split_segment_for_srt(text, start=2.0, end=12.0, max_chars=30)

        assert len(cues) >= 2
        # Merged English clauses should be separated by a single space
        assert cues[0]["text"] == "Hello world. How are you?"
        assert cues[0]["start"] == pytest.approx(2.0)
        assert cues[-1]["end"] == pytest.approx(12.0)
        for i in range(1, len(cues)):
            assert cues[i]["start"] == pytest.approx(cues[i - 1]["end"])

    def test_split_segment_for_srt_english_wraps_on_word_boundaries(self) -> None:
        text = "Now Evan just showed you a few of the factories that build software here at GitHub."
        cues = TranscriptService.split_segment_for_srt(text, 0.0, 8.0, max_chars=42)
        for cue in cues:
            assert len(cue["text"]) <= 42
        # No English word should be split mid-word (e.g. "fact" / "ories")
        assert [c["text"] for c in cues] == [
            "Now Evan just showed you a few of the",
            "factories that build software here at",
            "GitHub.",
        ]
        assert cues[0]["start"] == pytest.approx(0.0)
        assert cues[-1]["end"] == pytest.approx(8.0)

    def test_split_segment_for_srt_hard_wrap_without_punctuation(self) -> None:
        text = "abcdefghijklmnopqrstuvwxyz"
        cues = TranscriptService.split_segment_for_srt(text, start=0.0, end=26.0, max_chars=10)
        assert [c["text"] for c in cues] == ["abcdefghij", "klmnopqrst", "uvwxyz"]
        assert cues[0]["end"] == pytest.approx(10.0)
        assert cues[1]["end"] == pytest.approx(20.0)
        assert cues[2]["end"] == pytest.approx(26.0)

    def test_build_srt_and_save_srt(self, tmp_path: Path) -> None:
        svc = TranscriptService(output_dir=tmp_path)
        assert svc.build_srt([]) == ""
        assert svc.build_srt([{"text": "   ", "start": 0.0, "end": 1.0}]) == ""

        segments = [
            {"text": "First line.", "start": 0.0, "end": 1.5},
            {"text": "   ", "start": 1.5, "end": 2.0},
            {"text": "Second line.", "start": 2.25, "end": 4.75},
        ]
        srt_text = svc.build_srt(segments, max_chars=42)
        expected = (
            "1\n00:00:00,000 --> 00:00:01,500\nFirst line.\n\n"
            "2\n00:00:02,250 --> 00:00:04,750\nSecond line.\n"
        )
        assert srt_text == expected

        srt_path = svc.save_srt("demo", segments, max_chars=42)
        assert srt_path == tmp_path / "demo.srt"
        assert srt_path.read_text(encoding="utf-8") == expected


# ---------------------------------------------------------------------------
# DownloadService
# ---------------------------------------------------------------------------


class TestDownloadService:
    @pytest.mark.parametrize(
        ("raw", "expected"),
        [
            ("normal_title", "normal_title"),
            ('bad/name\\with:chars*?"<>|here', "bad_name_with_chars_here"),
            ("  padded title  ", "padded title"),
            ("   ", "audio"),
            ("", "audio"),
            ("中文標題：測試/影片", "中文標題：測試_影片"),
        ],
    )
    def test_sanitize_filename(self, raw: str, expected: str) -> None:
        assert sanitize_filename(raw) == expected

    def test_sanitize_filename_truncates_to_120_chars(self) -> None:
        long_name = "a" * 200
        result = sanitize_filename(long_name)
        assert len(result) == 120
        assert result == "a" * 120


# ---------------------------------------------------------------------------
# ModelService
# ---------------------------------------------------------------------------


class TestModelService:
    def test_resolve_model_aliases_and_raw_repo_id(self) -> None:
        assert ModelService.resolve_model("2b") == MODEL_ALIASES["2b"]
        assert ModelService.resolve_model("2B") == MODEL_ALIASES["2b"]
        assert ModelService.resolve_model("nano") == MODEL_ALIASES["nano"]
        assert ModelService.resolve_model("NANO") == MODEL_ALIASES["nano"]
        assert ModelService.resolve_model("tinyasr") == MODEL_ALIASES["tinyasr"]
        assert ModelService.resolve_model("TINYASR") == MODEL_ALIASES["tinyasr"]

        raw_id = "mlx-community/cohere-transcribe-custom-4bit"
        assert ModelService.resolve_model(raw_id) == raw_id

    def test_tinyasr_language_mapping_and_transcribe(self, tmp_path: Path) -> None:
        from app.services.model_service import TINYASR_MODEL_ID, resolve_tinyasr_language

        assert resolve_tinyasr_language("zh") == "zh-Hant"
        assert resolve_tinyasr_language("zh-TW") == "zh-Hant"
        assert resolve_tinyasr_language("zh-CN") == "zh-Hans"
        assert resolve_tinyasr_language("en") == "en"
        assert resolve_tinyasr_language("ja") == "ja"

        fake_seg = MagicMock(text="你好世界", start=0.0, end=1.5)
        fake_result = MagicMock(text="你好世界", language="zh-Hant", segments=[fake_seg])
        fake_transcriber = MagicMock()
        fake_transcriber.transcribe.return_value = fake_result

        svc = ModelService()
        svc._tinyasr = fake_transcriber
        svc._active_model_id = TINYASR_MODEL_ID

        out = svc.transcribe(tmp_path / "dummy.wav", model_arg="tinyasr", language="zh")
        assert out["model"] == TINYASR_MODEL_ID
        assert out["text"] == "你好世界"
        assert out["segments"] == [{"text": "你好世界", "start": 0.0, "end": 1.5}]
        fake_transcriber.transcribe.assert_called_once_with(str(tmp_path / "dummy.wav"), language="zh-Hant")

        import numpy as np

        arr = np.zeros(1600, dtype=np.float32)
        arr_out = svc.transcribe_array(arr, model_arg="tinyasr", language="en")
        assert arr_out["model"] == TINYASR_MODEL_ID
        assert arr_out["text"] == "你好世界"


# ---------------------------------------------------------------------------
# SubtitleBroadcaster
# ---------------------------------------------------------------------------


class _FakeWebSocket:
    def __init__(self, fail: bool = False) -> None:
        self.fail = fail
        self.sent: list[dict[str, Any]] = []

    async def send_json(self, payload: dict[str, Any]) -> None:
        if self.fail:
            raise RuntimeError("connection closed")
        self.sent.append(payload)


class TestSubtitleBroadcaster:
    def test_subscribe_broadcast_dead_cleanup_and_unsubscribe(self) -> None:
        async def _scenario() -> None:
            broadcaster = SubtitleBroadcaster()

            # Broadcast with no subscribers is a safe no-op
            await broadcaster.broadcast({"type": "partial", "text": "nobody"})

            ws_alive = _FakeWebSocket()
            ws_dead = _FakeWebSocket(fail=True)
            ws_second = _FakeWebSocket()

            await broadcaster.subscribe(ws_alive)
            await broadcaster.subscribe(ws_dead)
            await broadcaster.subscribe(ws_second)

            msg1 = {"type": "partial", "text": "hello"}
            await broadcaster.broadcast(msg1)

            assert ws_alive.sent == [msg1]
            assert ws_second.sent == [msg1]
            assert ws_dead.sent == []

            # Dead subscriber must have been evicted
            ws_dead.fail = False
            msg2 = {"type": "final", "text": "world"}
            await broadcaster.broadcast(msg2)

            assert ws_alive.sent == [msg1, msg2]
            assert ws_second.sent == [msg1, msg2]
            assert ws_dead.sent == []

            # Explicit unsubscribe stops further delivery
            await broadcaster.unsubscribe(ws_second)
            # Unsubscribing again is a no-op
            await broadcaster.unsubscribe(ws_second)

            msg3 = {"type": "final", "text": "after-unsub"}
            await broadcaster.broadcast(msg3)

            assert ws_alive.sent == [msg1, msg2, msg3]
            assert ws_second.sent == [msg1, msg2]

        asyncio.run(_scenario())


# ---------------------------------------------------------------------------
# ObsStreamService
# ---------------------------------------------------------------------------


class TestObsStreamService:
    def _make_service(self, tmp_path: Path) -> ObsStreamService:
        return ObsStreamService(
            model_service=MagicMock(),
            transcript_service=TranscriptService(output_dir=tmp_path),
            translation_service=MagicMock(),
            broadcaster=SubtitleBroadcaster(),
        )

    def test_initial_status_defaults(self, tmp_path: Path) -> None:
        svc = self._make_service(tmp_path)
        assert svc.status() == {
            "running": False,
            "udp_url": "udp://0.0.0.0:9001",
            "model": "2b",
            "language": "zh",
            "traditional_chinese": True,
            "translate_to": None,
            "translate_model": None,
            "chunks_received": 0,
            "last_rms": 0.0,
            "last_error": None,
        }

    def test_update_config(self, tmp_path: Path) -> None:
        svc = self._make_service(tmp_path)

        status = svc.update_config(
            model="nano",
            language="en",
            traditional_chinese=False,
            translate_to="zh-TW",
            translate_model="2b",
        )
        assert status["running"] is False
        assert status["model"] == "nano"
        assert status["language"] == "en"
        assert status["traditional_chinese"] is False
        assert status["translate_to"] == "zh-TW"
        assert status["translate_model"] == "2b"

        # Partial update preserves untouched fields
        status = svc.update_config(model="2b")
        assert status["model"] == "2b"
        assert status["language"] == "en"
        assert status["translate_to"] == "zh-TW"
        assert status["translate_model"] == "2b"

        # clear_translate clears translate_to even if translate_to is passed
        status = svc.update_config(translate_to="ja", clear_translate=True)
        assert status["translate_to"] is None

        # Empty string translate_to and translate_model normalize to None
        svc.update_config(translate_to="ja", translate_model="8b")
        status = svc.update_config(translate_to="", translate_model="")
        assert status["translate_to"] is None
        assert status["translate_model"] is None
