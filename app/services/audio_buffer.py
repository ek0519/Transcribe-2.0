"""High-throughput, zero-copy-slice 16kHz PCM VAD & utterance buffer."""

from __future__ import annotations

from collections import deque
import math
from typing import Literal

import numpy as np

SAMPLE_RATE = 16000
MIN_SPEECH_SAMPLES = int(0.35 * SAMPLE_RATE)
PARTIAL_STEP_SAMPLES = int(1.2 * SAMPLE_RATE)
EventType = Literal["none", "partial", "final"]


def compute_rms(chunk: np.ndarray) -> float:
    """Fast BLAS-backed RMS energy without allocating a temporary squared array."""
    n = chunk.size
    if n == 0:
        return 0.0
    # float(np.dot(chunk, chunk)) dispatches to Accelerate sdot on Apple Silicon
    energy = float(np.dot(chunk, chunk))
    if not math.isfinite(energy) or energy <= 0.0:
        return 0.0
    return math.sqrt(energy / n)


class RealtimeAudioBuffer:
    """Pre-allocated float32 utterance accumulator with RMS VAD endpointing."""

    __slots__ = (
        "silence_s",
        "max_s",
        "rms_threshold",
        "_pre_roll",
        "_buf",
        "_len",
        "_voiced_samples",
        "_silence_samples",
        "_samples_since_partial",
        "in_speech",
    )

    def __init__(
        self,
        silence_s: float = 0.75,
        max_s: float = 15.0,
        rms_threshold: float = 0.012,
        max_capacity_s: float = 32.0,
    ) -> None:
        self.silence_s = silence_s
        self.max_s = max_s
        self.rms_threshold = rms_threshold
        self._pre_roll: deque[np.ndarray] = deque(maxlen=4)
        self._buf = np.empty(int(max_capacity_s * SAMPLE_RATE), dtype=np.float32)
        self._len = 0
        self._voiced_samples = 0
        self._silence_samples = 0
        self._samples_since_partial = 0
        self.in_speech = False

    def reset(self) -> None:
        self._pre_roll.clear()
        self._len = 0
        self._voiced_samples = 0
        self._silence_samples = 0
        self._samples_since_partial = 0
        self.in_speech = False

    def _append(self, chunk: np.ndarray) -> None:
        n = chunk.size
        if n == 0:
            return
        avail = self._buf.size - self._len
        if n > avail:
            # Grow rarely if max_s > initial capacity
            new_buf = np.empty(max(self._buf.size * 2, self._len + n), dtype=np.float32)
            new_buf[: self._len] = self._buf[: self._len]
            self._buf = new_buf
        self._buf[self._len : self._len + n] = chunk
        self._len += n

    def audio_view(self) -> np.ndarray:
        """Zero-copy view of accumulated utterance audio."""
        return self._buf[: self._len]

    def audio_copy(self) -> np.ndarray:
        """Contiguous copy safe to hand off across threads before reset()."""
        return self._buf[: self._len].copy()

    def push(self, chunk: np.ndarray) -> tuple[EventType, float]:
        """Feed a float32 PCM chunk; return (event, rms)."""
        if chunk.size == 0:
            return "none", 0.0
        rms = compute_rms(chunk)
        is_voiced = rms >= self.rms_threshold

        if not self.in_speech:
            if is_voiced:
                self.in_speech = True
                for prev in self._pre_roll:
                    self._append(prev)
                self._pre_roll.clear()
                self._append(chunk)
                self._voiced_samples = chunk.size
                self._samples_since_partial = chunk.size
                self._silence_samples = 0
            else:
                self._pre_roll.append(chunk)
            return "none", rms

        self._append(chunk)
        self._samples_since_partial += chunk.size
        if is_voiced:
            self._voiced_samples += chunk.size
            self._silence_samples = 0
        else:
            self._silence_samples += chunk.size

        if (
            self._silence_samples >= int(self.silence_s * SAMPLE_RATE)
            or self._len >= int(self.max_s * SAMPLE_RATE)
        ):
            if self._voiced_samples >= MIN_SPEECH_SAMPLES:
                return "final", rms
            self.reset()
            return "none", rms
        if self._samples_since_partial >= PARTIAL_STEP_SAMPLES:
            self._samples_since_partial = 0
            return ("partial" if self._voiced_samples >= MIN_SPEECH_SAMPLES else "none"), rms
        return "none", rms
