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
SILENCE_COMMIT_SAMPLES = int(0.75 * SAMPLE_RATE)
MAX_UTTERANCE_SAMPLES = int(15.0 * SAMPLE_RATE)
RMS_THRESHOLD = 0.012


@router.websocket("/ws/transcribe")
async def ws_transcribe(
    websocket: WebSocket,
    model: str = "nano",
    language: str = "zh",
    traditional_chinese: bool = True,
    translate_to: str | None = None,
) -> None:
    """Stream 16kHz float32 mono PCM over WebSocket and emit partial/final transcripts."""
    await websocket.accept()

    model_service = websocket.app.state.model_service
    transcript_service = websocket.app.state.transcript_service
    translation_service = websocket.app.state.translation_service

    active_model = model
    active_lang = language
    active_tc = traditional_chinese
    active_translate_to = translate_to or None

    model_id, load_time = await asyncio.to_thread(model_service.switch_model, active_model)
    await websocket.send_json(
        {
            "type": "ready",
            "model": model_id,
            "language": active_lang,
            "traditional_chinese": active_tc,
            "translate_to": active_translate_to,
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
            )
            payload["translate_to"] = active_translate_to
            payload["translated_text"] = tr["text"]
            payload["translate_time_s"] = tr["translate_time_s"]
        await websocket.send_json(payload)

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
                            "load_time_s": lt,
                        }
                    )
                elif cmd == "commit":
                    if in_speech:
                        await run_inference("final")
                    reset_buffer()
                elif cmd == "clear":
                    reset_buffer()
                continue

            raw_bytes = message.get("bytes")
            if not raw_bytes:
                continue

            chunk = np.frombuffer(raw_bytes, dtype=np.float32)
            if chunk.size == 0:
                continue

            rms = float(np.sqrt(np.mean(np.square(chunk))))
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
                await run_inference("final")
                reset_buffer()
            elif samples_since_partial >= PARTIAL_STEP_SAMPLES:
                samples_since_partial = 0
                await run_inference("partial")
    except WebSocketDisconnect:
        pass
