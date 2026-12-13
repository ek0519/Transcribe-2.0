"""Receives OBS FFmpeg UDP audio stream, runs VAD + MLX ASR, and broadcasts subtitles."""

from __future__ import annotations

import asyncio
import subprocess
import threading
from typing import Any

import numpy as np

from app.services.audio_buffer import RealtimeAudioBuffer, SAMPLE_RATE
from app.services.model_service import ModelService
from app.services.subtitle_broadcaster import SubtitleBroadcaster
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

CHUNK_BYTES = 2048 * 4  # 2048 float32 mono samples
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
        translate_model: str | None = None,
        clear_translate: bool = False,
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
            self._model = model
            self._language = language
            self._traditional_chinese = traditional_chinese
            self._translate_to = translate_to or None
            if translate_model is not None:
                self._translate_model = translate_model or None
            if self._running:
                return self.status()

            self._loop = loop
            self._udp_url = udp_url
            self._last_error = None
            self._chunks_received = 0
            self._last_rms = 0.0
            self._stop_event.clear()

            sep = "&" if "?" in udp_url else "?"
            cmd = [
                "ffmpeg", "-hide_banner", "-loglevel", "error",
                "-fflags", "+nobuffer", "-flags", "low_delay",
                "-probesize", "32768", "-analyzeduration", "500000",
                "-i", f"{udp_url}{sep}overrun_nonfatal=1",
                "-vn", "-ac", "1", "-ar", str(SAMPLE_RATE),
                "-f", "f32le", "-flush_packets", "1", "pipe:1",
            ]
            self._proc = subprocess.Popen(
                cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0
            )
            self._running = True
            self._thread = threading.Thread(target=self._reader_loop, daemon=True)
            self._thread.start()
        return self.status()

    def stop(self) -> dict[str, Any]:
        self._stop_event.set()
        with self._lock:
            proc, thread = self._proc, self._thread
            self._proc = self._thread = None
            self._running = False
        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=2)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        if thread is not None and thread.is_alive():
            thread.join(timeout=2)
        return self.status()

    def _emit(self, payload: dict[str, Any]) -> None:
        if self._loop is not None and not self._loop.is_closed():
            asyncio.run_coroutine_threadsafe(self._broadcaster.broadcast(payload), self._loop)

    def _reader_loop(self) -> None:
        buf = RealtimeAudioBuffer(silence_s=0.75, max_s=15.0, rms_threshold=RMS_THRESHOLD)

        def run_inference(msg_type: str) -> None:
            audio = buf.audio_copy()
            if audio.size == 0:
                return
            with self._lock:
                model, lang, tc = self._model, self._language, self._traditional_chinese
                tr_to, tr_model = self._translate_to, self._translate_model

            res = self._model_service.transcribe_array(audio, model, lang, True, 256)
            text = self._transcript_service.convert_text(res["text"], lang, tc)
            if not text:
                return
            payload: dict[str, Any] = {
                "type": msg_type,
                "text": text,
                "infer_time_s": res["infer_time_s"],
                "duration_s": round(audio.size / SAMPLE_RATE, 2),
                "model": res["model"],
            }
            if msg_type == "final" and tr_to:
                tr = self._translation_service.translate(text, tr_to, lang, tr_model)
                payload["translate_to"] = tr_to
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
                    err = proc.stderr.read().decode("utf-8", errors="ignore").strip() if proc.stderr else ""
                    with self._lock:
                        self._running = False
                        if err and not self._stop_event.is_set():
                            self._last_error = err
                break
            usable = len(raw) - (len(raw) % 4)
            if usable <= 0:
                continue
            event, rms = buf.push(np.frombuffer(raw[:usable], dtype=np.float32))
            with self._lock:
                self._chunks_received += 1
                self._last_rms = rms
            if event == "final":
                run_inference("final")
                buf.reset()
            elif event == "partial":
                run_inference("partial")
