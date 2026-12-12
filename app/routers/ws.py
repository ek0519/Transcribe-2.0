"""WebSocket endpoint for real-time streaming speech transcription."""

import asyncio
from collections import deque
import json
import numpy as np
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter(prefix="/api/v1", tags=["realtime"])

SAMPLE_RATE = 16000
PRE_ROLL_SAMPLES = int(0.25 * SAMPLE_RATE)
MIN_SPEECH_SAMPLES = int(0.35 * SAMPLE_RATE)
PARTIAL_STEP_SAMPLES = int(1.2 * SAMPLE_RATE)
DEFAULT_SILENCE_COMMIT_S = 0.75
DEFAULT_MAX_UTTERANCE_S = 15.0
DEFAULT_RMS_THRESHOLD = 0.012


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, float(val)))


@router.websocket("/ws/transcribe")
async def ws_transcribe(
    websocket: WebSocket,
    model: str = "nano",
    language: str = "zh",
    traditional_chinese: bool = True,
    translate_to: str | None = None,
    translate_model: str | None = None,
    vad_silence_s: float | None = None,
    vad_max_s: float | None = None,
    vad_rms_threshold: float | None = None,
) -> None:
    """Stream 16kHz float32 mono PCM over WebSocket and emit partial/final transcripts."""
    await websocket.accept()

    model_service = websocket.app.state.model_service
    transcript_service = websocket.app.state.transcript_service
    translation_service = websocket.app.state.translation_service
    broadcaster = getattr(websocket.app.state, "subtitle_broadcaster", None)

    active_model = model
    active_lang = language
    active_tc = traditional_chinese
    active_translate_to = translate_to or None
    active_translate_model = translate_model or None
    active_silence_s = (
        _clamp(vad_silence_s, 0.2, 3.0)
        if vad_silence_s is not None
        else DEFAULT_SILENCE_COMMIT_S
    )
    active_max_s = (
        _clamp(vad_max_s, 3.0, 30.0)
        if vad_max_s is not None
        else DEFAULT_MAX_UTTERANCE_S
    )
    active_rms_threshold = (
        _clamp(vad_rms_threshold, 0.002, 0.1)
        if vad_rms_threshold is not None
        else DEFAULT_RMS_THRESHOLD
    )

    model_id, load_time = await asyncio.to_thread(model_service.switch_model, active_model)
    await websocket.send_json(
        {
            "type": "ready",
            "model": model_id,
            "language": active_lang,
            "traditional_chinese": active_tc,
            "translate_to": active_translate_to,
            "translate_model": translation_service.resolve_model_id(active_translate_model)
            if active_translate_model
            else translation_service.model_id,
            "vad_silence_s": active_silence_s,
            "vad_max_s": active_max_s,
            "vad_rms_threshold": active_rms_threshold,
            "load_time_s": load_time,
        }
    )

    pre_roll: deque[np.ndarray] = deque(maxlen=4)
    utterance_chunks: list[np.ndarray] = []
    utterance_samples = 0
    silence_samples = 0
    samples_since_partial = 0
    in_speech = False

    def reset_buffer() -> None:
        nonlocal utterance_samples, silence_samples, samples_since_partial, in_speech
        utterance_chunks.clear()
        pre_roll.clear()
        utterance_samples = 0
        silence_samples = 0
        samples_since_partial = 0
        in_speech = False

    async def run_inference(msg_type: str) -> None:
        if utterance_samples < MIN_SPEECH_SAMPLES:
            return
        audio = np.concatenate(utterance_chunks)
        res = await asyncio.to_thread(
            model_service.transcribe_array,
            audio,
            active_model,
            active_lang,
            True,
            256,
        )
        text = transcript_service.convert_text(res["text"], active_lang, active_tc)
        if not text:
            return
        payload = {
            "type": msg_type,
            "text": text,
            "infer_time_s": res["infer_time_s"],
            "duration_s": round(len(audio) / SAMPLE_RATE, 2),
            "model": res["model"],
        }
        if msg_type == "final" and active_translate_to:
            tr = await asyncio.to_thread(
                translation_service.translate,
                text,
                active_translate_to,
                active_lang,
                active_translate_model,
            )
            payload["translate_to"] = active_translate_to
            payload["translated_text"] = tr["text"]
            payload["translate_time_s"] = tr["translate_time_s"]
        await websocket.send_json(payload)
        if broadcaster is not None:
            await broadcaster.broadcast(payload)

    try:
        while True:
            message = await websocket.receive()
            if message["type"] == "websocket.disconnect":
                break

            if message.get("text") is not None:
                data = json.loads(message["text"])
                cmd = data.get("type")
                if cmd == "config":
                    active_model = data.get("model", active_model)
                    active_lang = data.get("language", active_lang)
                    active_tc = bool(data.get("traditional_chinese", active_tc))
                    if "translate_to" in data:
                        active_translate_to = data.get("translate_to") or None
                    if "translate_model" in data:
                        active_translate_model = data.get("translate_model") or None
                    if data.get("vad_silence_s") is not None:
                        active_silence_s = _clamp(data["vad_silence_s"], 0.2, 3.0)
                    if data.get("vad_max_s") is not None:
                        active_max_s = _clamp(data["vad_max_s"], 3.0, 30.0)
                    if data.get("vad_rms_threshold") is not None:
                        active_rms_threshold = _clamp(data["vad_rms_threshold"], 0.002, 0.1)
                    new_id, lt = await asyncio.to_thread(
                        model_service.switch_model, active_model
                    )
                    await websocket.send_json(
                        {
                            "type": "ready",
                            "model": new_id,
                            "language": active_lang,
                            "traditional_chinese": active_tc,
                            "translate_to": active_translate_to,
                            "translate_model": translation_service.resolve_model_id(active_translate_model)
                            if active_translate_model
                            else translation_service.model_id,
                            "vad_silence_s": active_silence_s,
                            "vad_max_s": active_max_s,
                            "vad_rms_threshold": active_rms_threshold,
                            "load_time_s": lt,
                        }
                    )
                elif cmd == "commit":
                    if in_speech:
                        await run_inference("final")
                    reset_buffer()
                elif cmd == "clear":
                    reset_buffer()
                    if broadcaster is not None:
                        await broadcaster.broadcast({"type": "clear"})
                continue

            raw_bytes = message.get("bytes")
            if not raw_bytes:
                continue

            chunk = np.frombuffer(raw_bytes, dtype=np.float32)
            if chunk.size == 0:
                continue

            rms = float(np.sqrt(np.mean(np.square(chunk))))
            is_voiced = rms >= active_rms_threshold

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

            silence_commit_samples = int(active_silence_s * SAMPLE_RATE)
            max_utterance_samples = int(active_max_s * SAMPLE_RATE)
            if (
                silence_samples >= silence_commit_samples
                or utterance_samples >= max_utterance_samples
            ):
                await run_inference("final")
                reset_buffer()
            elif samples_since_partial >= PARTIAL_STEP_SAMPLES:
                samples_since_partial = 0
                await run_inference("partial")
    except WebSocketDisconnect:
        pass


@router.websocket("/ws/subtitles")
async def ws_subtitles(websocket: WebSocket) -> None:
    """Read-only WebSocket stream broadcasting live subtitles to OBS/overlay viewers."""
    await websocket.accept()
    broadcaster = websocket.app.state.subtitle_broadcaster
    await broadcaster.subscribe(websocket)
    await websocket.send_json({"type": "ready"})
    try:
        while True:
            msg = await websocket.receive()
            if msg["type"] == "websocket.disconnect":
                break
    except WebSocketDisconnect:
        pass
    finally:
        await broadcaster.unsubscribe(websocket)
