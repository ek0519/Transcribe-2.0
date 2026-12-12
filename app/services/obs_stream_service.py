"""Receives OBS FFmpeg UDP audio stream, runs VAD + MLX ASR, and broadcasts subtitles."""

from __future__ import annotations

import asyncio
from collections import deque
import subprocess
import threading
from typing import Any

import numpy as np

from app.services.model_service import ModelService
from app.services.subtitle_broadcaster import SubtitleBroadcaster
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

SAMPLE_RATE = 16000
CHUNK_SAMPLES = 2048
CHUNK_BYTES = CHUNK_SAMPLES * 4  # float32 mono
PRE_ROLL_SAMPLES = int(0.25 * SAMPLE_RATE)
MIN_SPEECH_SAMPLES = int(0.35 * SAMPLE_RATE)
PARTIAL_STEP_SAMPLES = int(1.2 * SAMPLE_RATE)
SILENCE_COMMIT_SAMPLES = int(0.75 * SAMPLE_RATE)
MAX_UTTERANCE_SAMPLES = int(15.0 * SAMPLE_RATE)
RMS_THRESHOLD = 0.004


class ObsStreamService:
    """Listens on a local UDP port via ffmpeg and emits live subtitles."""

    def __init__(
        self,
        model_service: ModelService,
        transcript_service: TranscriptService,
        translation_service: TranslationService,
        broadcaster: SubtitleBroadcaster,
    ) -> None:
        self._model_service = model_service
        self._transcript_service = transcript_service
        self._translation_service = translation_service
        self._broadcaster = broadcaster

        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._proc: subprocess.Popen[bytes] | None = None

        self._running = False
        self._udp_url = "udp://0.0.0.0:9001"
        self._model = "2b"
        self._language = "zh"
        self._traditional_chinese = True
        self._translate_to: str | None = None
        self._translate_model: str | None = None
        self._last_error: str | None = None
        self._chunks_received = 0
        self._last_rms = 0.0

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "running": self._running,
                "udp_url": self._udp_url,
                "model": self._model,
                "language": self._language,
                "traditional_chinese": self._traditional_chinese,
                "translate_to": self._translate_to,
                "translate_model": self._translate_model,
                "chunks_received": self._chunks_received,
                "last_rms": round(self._last_rms, 4),
                "last_error": self._last_error,
            }

    def update_config(
        self,
        model: str | None = None,
        language: str | None = None,
        traditional_chinese: bool | None = None,
        translate_to: str | None = None,
        clear_translate: bool = False,
        translate_model: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if model is not None:
                self._model = model
            if language is not None:
                self._language = language
            if traditional_chinese is not None:
                self._traditional_chinese = traditional_chinese
            if clear_translate:
                self._translate_to = None
            elif translate_to is not None:
                self._translate_to = translate_to or None
            if translate_model is not None:
                self._translate_model = translate_model or None
        return self.status()

    def start(
        self,
        loop: asyncio.AbstractEventLoop,
        udp_url: str = "udp://0.0.0.0:9001",
        model: str = "2b",
        language: str = "zh",
        traditional_chinese: bool = True,
        translate_to: str | None = None,
        translate_model: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            if self._running:
                self._model = model
                self._language = language
                self._traditional_chinese = traditional_chinese
                self._translate_to = translate_to or None
                self._translate_model = translate_model or None
                return {
                    "running": True,
                    "udp_url": self._udp_url,
                    "model": self._model,
                    "language": self._language,
                    "traditional_chinese": self._traditional_chinese,
                    "translate_to": self._translate_to,
                    "translate_model": self._translate_model,
                    "last_error": self._last_error,
                }

            self._loop = loop
            self._udp_url = udp_url
            self._model = model
            self._language = language
            self._traditional_chinese = traditional_chinese
            self._translate_to = translate_to or None
            self._translate_model = translate_model or None
            self._last_error = None
            self._chunks_received = 0
            self._last_rms = 0.0
            self._stop_event.clear()

            listen_url = (
                f"{udp_url}&overrun_nonfatal=1"
                if "?" in udp_url
                else f"{udp_url}?overrun_nonfatal=1"
            )
            cmd = [
                "ffmpeg",
                "-hide_banner",
                "-loglevel",
                "error",
                "-fflags",
                "+nobuffer",
                "-flags",
                "low_delay",
                "-probesize",
                "32768",
                "-analyzeduration",
                "500000",
                "-i",
                listen_url,
                "-vn",
                "-ac",
                "1",
                "-ar",
                str(SAMPLE_RATE),
                "-f",
                "f32le",
                "-flush_packets",
                "1",
                "pipe:1",
            ]
            self._proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            self._running = True
            self._thread = threading.Thread(target=self._run_loop, daemon=True)
            self._thread.start()
            return {
                "running": True,
                "udp_url": self._udp_url,
                "model": self._model,
                "language": self._language,
                "traditional_chinese": self._traditional_chinese,
                "translate_to": self._translate_to,
                "translate_model": self._translate_model,
                "last_error": None,
            }

    def stop(self) -> dict[str, Any]:
        self._stop_event.set()
        with self._lock:
            proc = self._proc
            thread = self._thread
            self._proc = None
            self._thread = None
            self._running = False

        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=2.0)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        if thread is not None and thread.is_alive():
            thread.join(timeout=2.0)
        return self.status()

    def _emit(self, payload: dict[str, Any]) -> None:
        loop = self._loop
        if loop is None or loop.is_closed():
            return
        asyncio.run_coroutine_threadsafe(self._broadcaster.broadcast(payload), loop)

    def _run_loop(self) -> None:
        self._model_service.switch_model(self._model)

        pre_roll: deque[np.ndarray] = deque(maxlen=max(1, PRE_ROLL_SAMPLES // CHUNK_SAMPLES))
        utterance_chunks: list[np.ndarray] = []
        utterance_samples = 0
        samples_since_partial = 0
        silence_samples = 0
        in_speech = False

        def reset_buffer() -> None:
            nonlocal utterance_samples, samples_since_partial, silence_samples, in_speech
            utterance_chunks.clear()
            utterance_samples = 0
            samples_since_partial = 0
            silence_samples = 0
            in_speech = False

        def run_inference(msg_type: str) -> None:
            if not utterance_chunks or utterance_samples < MIN_SPEECH_SAMPLES:
                return
            with self._lock:
                active_model = self._model
                active_lang = self._language
                active_tc = self._traditional_chinese
                active_translate_to = self._translate_to
                active_translate_model = self._translate_model

            audio = np.concatenate(utterance_chunks)
            res = self._model_service.transcribe_array(
                audio, active_model, active_lang, True, 256
            )
            text = self._transcript_service.convert_text(
                res["text"], active_lang, active_tc
            )
            if not text:
                return
            payload: dict[str, Any] = {
                "type": msg_type,
                "text": text,
                "infer_time_s": res["infer_time_s"],
                "duration_s": round(len(audio) / SAMPLE_RATE, 2),
                "model": res["model"],
            }
            if msg_type == "final" and active_translate_to:
                tr = self._translation_service.translate(
                    text, active_translate_to, active_lang, active_translate_model
                )
                payload["translate_to"] = active_translate_to
                payload["translated_text"] = tr["text"]
                payload["translate_time_s"] = tr["translate_time_s"]
            self._emit(payload)

        proc = self._proc
        stdout = proc.stdout if proc is not None else None
        if stdout is None:
            with self._lock:
                self._running = False
                self._last_error = "ffmpeg stdout unavailable"
            return

        while not self._stop_event.is_set():
            raw = stdout.read(CHUNK_BYTES)
            if not raw:
                if proc is not None and proc.poll() is not None:
                    err = ""
                    if proc.stderr is not None:
                        err = proc.stderr.read().decode("utf-8", errors="ignore").strip()
                    with self._lock:
                        self._running = False
                        if err and not self._stop_event.is_set():
                            self._last_error = err
                break

            usable = len(raw) - (len(raw) % 4)
            if usable <= 0:
                continue
            chunk = np.frombuffer(raw[:usable], dtype=np.float32)
            rms = float(np.sqrt(np.mean(np.square(chunk))))
            with self._lock:
                self._chunks_received += 1
                self._last_rms = rms
            is_voiced = rms >= RMS_THRESHOLD

            if not in_speech:
                if is_voiced:
                    in_speech = True
                    for prev in pre_roll:
                        utterance_chunks.append(prev)
                        utterance_samples += prev.size
                    pre_roll.clear()
                    utterance_chunks.append(chunk)
                    utterance_samples += chunk.size
                    samples_since_partial = chunk.size
                    silence_samples = 0
                else:
                    pre_roll.append(chunk)
                continue

            utterance_chunks.append(chunk)
            utterance_samples += chunk.size
            samples_since_partial += chunk.size

            if is_voiced:
                silence_samples = 0
            else:
                silence_samples += chunk.size

            if (
                silence_samples >= SILENCE_COMMIT_SAMPLES
                or utterance_samples >= MAX_UTTERANCE_SAMPLES
            ):
                run_inference("final")
                reset_buffer()
            elif samples_since_partial >= PARTIAL_STEP_SAMPLES:
                samples_since_partial = 0
                run_inference("partial")
