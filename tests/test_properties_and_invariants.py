"""Property-based tests (Hypothesis) encoding past bug fixes and proving implicit invariants."""

from __future__ import annotations

import math
from pathlib import Path
import re
import sys
import uuid

from hypothesis import given, settings, strategies as st
import numpy as np
import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.routers.ws import _clamp
from app.services.audio_buffer import MIN_SPEECH_SAMPLES, RealtimeAudioBuffer, compute_rms
from app.services.download_service import sanitize_filename
from app.services.meeting_service import MeetingValidationError, _validate_meeting_uuid
from app.services.meeting_summary_service import MeetingSummaryService
from app.services.model_service import ModelService
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

_SRT_TS_RE = re.compile(r"^(\d{2,}):(\d{2}):(\d{2}),(\d{3})$")
_WS_RE = re.compile(r"\s+")


# ---------------------------------------------------------------------------
# 1. SRT timestamp formatting (millisecond rollover, negatives, NaN/inf)
# ---------------------------------------------------------------------------


@given(
    st.one_of(
        st.floats(min_value=-1e7, max_value=1e7, allow_nan=False, allow_infinity=False),
        st.sampled_from([float("nan"), float("inf"), float("-inf")]),
    )
)
def test_prop_srt_timestamp_format_always_valid(seconds: float) -> None:
    formatted = TranscriptService.format_srt_timestamp(seconds)
    m = _SRT_TS_RE.match(formatted)
    assert m is not None, f"Invalid SRT timestamp: {formatted!r}"
    _, mm, ss, ms = (int(g) for g in m.groups())
    assert 0 <= mm <= 59
    assert 0 <= ss <= 59
    assert 0 <= ms <= 999


@given(
    st.floats(min_value=0.0, max_value=1e6, allow_nan=False, allow_infinity=False),
    st.floats(min_value=0.0, max_value=1e6, allow_nan=False, allow_infinity=False),
)
def test_prop_srt_timestamp_monotonic(a: float, b: float) -> None:
    lo, hi = (a, b) if a <= b else (b, a)
    t_lo = TranscriptService.format_srt_timestamp(lo)
    t_hi = TranscriptService.format_srt_timestamp(hi)

    def _to_ms(ts: str) -> int:
        hh, mm, ss, ms = (int(g) for g in _SRT_TS_RE.match(ts).groups())  # type: ignore[union-attr]
        return ((hh * 60 + mm) * 60 + ss) * 1000 + ms

    assert _to_ms(t_lo) <= _to_ms(t_hi)


# ---------------------------------------------------------------------------
# 2. SRT segmentation (oversized clause fix, max_chars<=0 guard, conservation)
# ---------------------------------------------------------------------------


@given(
    text=st.text(min_size=0, max_size=300),
    start=st.floats(min_value=0.0, max_value=10_000.0, allow_nan=False, allow_infinity=False),
    duration=st.floats(min_value=0.01, max_value=600.0, allow_nan=False, allow_infinity=False),
    max_chars=st.integers(min_value=-5, max_value=80),
)
@settings(max_examples=150)
def test_prop_split_segment_for_srt_bounds_monotonicity_and_conservation(
    text: str, start: float, duration: float, max_chars: int
) -> None:
    end = start + duration
    cues = TranscriptService.split_segment_for_srt(text, start, end, max_chars=max_chars)
    stripped = text.strip()
    if not stripped:
        assert cues == []
        return

    eff_max = max(1, max_chars)
    prev_end = start
    for idx, cue in enumerate(cues):
        assert 1 <= len(cue["text"]) <= eff_max
        assert cue["start"] >= prev_end - 1e-9
        assert cue["end"] >= cue["start"] - 1e-9
        assert cue["end"] <= end + 1e-9
        prev_end = cue["end"]
    assert math.isclose(cues[0]["start"], start, rel_tol=1e-9, abs_tol=1e-9)
    assert math.isclose(cues[-1]["end"], end, rel_tol=1e-9, abs_tol=1e-9)

    # Invariant: every non-whitespace character from input is conserved in order
    orig_non_ws = _WS_RE.sub("", stripped)
    joined_non_ws = _WS_RE.sub("", "".join(c["text"] for c in cues))
    assert joined_non_ws == orig_non_ws


# ---------------------------------------------------------------------------
# 3. sanitize_filename path-safety invariant (prevents '..', '.', null bytes)
# ---------------------------------------------------------------------------


@given(st.text(min_size=0, max_size=300))
@settings(max_examples=200)
def test_prop_sanitize_filename_is_single_safe_component(raw: str) -> None:
    safe = sanitize_filename(raw)
    assert 1 <= len(safe) <= 120
    assert safe not in {".", ".."}
    assert not all(ch == "." for ch in safe)
    assert not any(ch in '\\/:*?"<>|' or ord(ch) < 32 for ch in safe)
    assert Path(safe).name == safe


# ---------------------------------------------------------------------------
# 4. TranslationService._chunk_text bound & conservation (space-less CJK fix)
# ---------------------------------------------------------------------------


@given(
    text=st.text(min_size=0, max_size=400),
    max_chars=st.integers(min_value=1, max_value=100),
)
@settings(max_examples=150)
def test_prop_translation_chunk_text_strict_bound_and_conservation(
    text: str, max_chars: int
) -> None:
    chunks = TranslationService._chunk_text(text, max_chars=max_chars)
    if not text.strip():
        assert chunks == []
        return
    for chunk in chunks:
        assert 1 <= len(chunk) <= max_chars
    assert _WS_RE.sub("", "".join(chunks)) == _WS_RE.sub("", text)


# ---------------------------------------------------------------------------
# 5. MeetingSummaryService.split_transcript strict bound & conservation
# ---------------------------------------------------------------------------


@given(
    text=st.text(min_size=0, max_size=500),
    max_chars=st.integers(min_value=1, max_value=120),
)
@settings(max_examples=150)
def test_prop_meeting_split_transcript_strict_bound_and_conservation(
    text: str, max_chars: int
) -> None:
    chunks = MeetingSummaryService.split_transcript(text, max_chars=max_chars)
    if not text.strip():
        assert chunks == []
        return
    for chunk in chunks:
        assert 1 <= len(chunk) <= max_chars
    assert _WS_RE.sub("", "".join(chunks)) == _WS_RE.sub("", text)


# ---------------------------------------------------------------------------
# 6. Meeting UUID validator (path traversal rejection & canonicalization)
# ---------------------------------------------------------------------------


@given(st.uuids())
def test_prop_validate_meeting_uuid_accepts_all_valid_uuids(u: uuid.UUID) -> None:
    assert _validate_meeting_uuid(str(u).upper()) == str(u)
    assert _validate_meeting_uuid(u.hex) == str(u)


@given(st.text(min_size=0, max_size=80))
def test_prop_validate_meeting_uuid_rejects_invalid_strings(raw: str) -> None:
    try:
        expected = str(uuid.UUID(raw))
    except (ValueError, AttributeError, TypeError):
        with pytest.raises(MeetingValidationError):
            _validate_meeting_uuid(raw)
    else:
        assert _validate_meeting_uuid(raw) == expected


# ---------------------------------------------------------------------------
# 7. ws._clamp bounds & idempotency
# ---------------------------------------------------------------------------


@given(
    val=st.floats(min_value=-1e6, max_value=1e6, allow_nan=False, allow_infinity=False),
    a=st.floats(min_value=-1e3, max_value=1e3, allow_nan=False, allow_infinity=False),
    b=st.floats(min_value=-1e3, max_value=1e3, allow_nan=False, allow_infinity=False),
)
def test_prop_ws_clamp_bounded_and_idempotent(val: float, a: float, b: float) -> None:
    lo, hi = (a, b) if a <= b else (b, a)
    c = _clamp(val, lo, hi)
    assert lo <= c <= hi
    assert _clamp(c, lo, hi) == c


# ---------------------------------------------------------------------------
# 8. Model alias resolution idempotency
# ---------------------------------------------------------------------------


@given(st.text(min_size=0, max_size=80))
def test_prop_model_alias_resolution_idempotent(raw: str) -> None:
    r1 = ModelService.resolve_model(raw)
    assert ModelService.resolve_model(r1) == r1

    t1 = TranslationService.resolve_model_id(raw)
    assert TranslationService.resolve_model_id(t1) == t1


# ---------------------------------------------------------------------------
# 9. RealtimeAudioBuffer & compute_rms numerical invariants
# ---------------------------------------------------------------------------


@given(
    samples=st.lists(
        st.floats(min_value=-1.0, max_value=1.0, allow_nan=False, allow_infinity=False),
        min_size=1,
        max_size=512,
    ),
    scale=st.floats(min_value=-4.0, max_value=4.0, allow_nan=False, allow_infinity=False),
)
def test_prop_compute_rms_matches_reference_and_is_homogeneous(
    samples: list[float], scale: float
) -> None:
    arr = np.asarray(samples, dtype=np.float32)
    rms = compute_rms(arr)
    ref = float(np.sqrt(np.mean(np.square(arr.astype(np.float64)))))
    assert rms >= 0.0
    assert math.isclose(rms, ref, rel_tol=1e-4, abs_tol=1e-6)
    scaled_rms = compute_rms((arr * np.float32(scale)).astype(np.float32))
    assert math.isclose(scaled_rms, abs(scale) * rms, rel_tol=1e-3, abs_tol=1e-5)


def test_invariant_audio_buffer_never_emits_below_min_speech_samples() -> None:
    buf = RealtimeAudioBuffer(silence_s=0.1, max_s=5.0, rms_threshold=0.01)
    short_voiced = np.full(MIN_SPEECH_SAMPLES // 2, 0.2, dtype=np.float32)
    silence = np.zeros(4096, dtype=np.float32)
    ev1, _ = buf.push(short_voiced)
    assert ev1 == "none"
    # Even after exceeding silence_s, total voiced audio < MIN_SPEECH_SAMPLES -> no emit
    ev2, _ = buf.push(silence)
    assert ev2 == "none"


# ---------------------------------------------------------------------------
# 10. OpenCC convert_text language isolation invariant
# ---------------------------------------------------------------------------


@given(
    text=st.text(min_size=0, max_size=120),
    lang=st.sampled_from(["en", "ja", "ko", "fr", "de", "es"]),
)
def test_prop_convert_text_identity_for_non_zh_languages(
    text: str, lang: str, tmp_path_factory: pytest.TempPathFactory
) -> None:
    ts = TranscriptService(output_dir=tmp_path_factory.mktemp("out"))
    assert ts.convert_text(text, lang, traditional_chinese=True) == text
    assert ts.convert_text(text, "zh", traditional_chinese=False) == text
