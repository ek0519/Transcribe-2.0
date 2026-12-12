"""FastMCP server reusing app/services/ for YouTube download, MLX ASR, and translation."""

import asyncio
from pathlib import Path
from typing import Any

from fastmcp import FastMCP

from app.config import (
    DEFAULT_LANGUAGE,
    DEFAULT_MODEL,
    DEFAULT_TRANSLATE_MODEL_ALIAS,
    MEETING_LLM_API_KEY,
    MEETING_LLM_BASE_URL,
    MEETING_LLM_MODEL,
    MEETING_PROMPT_PATH,
    MODEL_ALIASES,
    TRANSLATE_MODEL_ALIASES,
)
from app.schemas import MeetingStatus
from app.services.download_service import DownloadService
from app.services.meeting_service import MeetingService
from app.services.meeting_summary_service import MeetingSummaryService
from app.services.model_service import ModelService
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

mcp = FastMCP(
    "Transcribe-2.0",
    instructions=(
        "Local Apple Silicon MLX speech-to-text (Cohere Transcribe 2.0) and "
        "translation (PLaMo 3 Translate) tools."
    ),
)

_services: dict[str, Any] = {}


def bind_services(
    download_service: DownloadService,
    model_service: ModelService,
    transcript_service: TranscriptService,
    translation_service: TranslationService,
    meeting_service: MeetingService | None = None,
) -> None:
    """Bind shared service singletons (used when mounted inside FastAPI)."""
    _services["download"] = download_service
    _services["model"] = model_service
    _services["transcript"] = transcript_service
    _services["translation"] = translation_service
    if meeting_service is not None:
        _services["meeting"] = meeting_service


def _get_services() -> tuple[
    DownloadService, ModelService, TranscriptService, TranslationService
]:
    """Return bound services or lazily initialize singletons for standalone MCP mode."""
    if "download" not in _services:
        bind_services(
            DownloadService(),
            ModelService(),
            TranscriptService(),
            TranslationService(),
        )
    return (
        _services["download"],
        _services["model"],
        _services["transcript"],
        _services["translation"],
    )


def _get_meeting_service() -> MeetingService:
    """Return bound MeetingService or lazily initialize one for standalone MCP mode."""
    if "meeting" not in _services:
        download_svc, model_svc, transcript_svc, _ = _get_services()
        summary_svc = MeetingSummaryService(
            base_url=MEETING_LLM_BASE_URL,
            api_key=MEETING_LLM_API_KEY,
            default_model=MEETING_LLM_MODEL,
            prompt_path=MEETING_PROMPT_PATH,
        )
        _services["meeting"] = MeetingService(
            download_service=download_svc,
            model_service=model_svc,
            transcript_service=transcript_svc,
            summary_service=summary_svc,
        )
    return _services["meeting"]


@mcp.tool()
async def get_youtube_info(url: str) -> dict[str, str | None]:
    """Fetch YouTube video ID, title, duration, and language without downloading."""
    download_svc, _, _, _ = _get_services()
    return await asyncio.to_thread(download_svc.fetch_youtube_info, url)


@mcp.tool()
async def list_models() -> dict[str, Any]:
    """List available MLX ASR and translation model aliases and currently loaded models."""
    _, model_svc, _, translation_svc = _get_services()
    return {
        "active_asr_model": model_svc.active_model_id,
        "available_asr_aliases": MODEL_ALIASES,
        "translation_model": translation_svc.model_id,
        "available_translate_aliases": TRANSLATE_MODEL_ALIASES,
    }


@mcp.tool()
async def switch_model(model: str = DEFAULT_MODEL) -> dict[str, Any]:
    """Load or switch the active MLX ASR model (e.g. '2b', 'nano')."""
    _, model_svc, _, _ = _get_services()
    active_model, load_time = await asyncio.to_thread(model_svc.switch_model, model)
    return {"active_model": active_model, "load_time_s": load_time}


@mcp.tool()
async def switch_translate_model(
    model: str = DEFAULT_TRANSLATE_MODEL_ALIAS,
) -> dict[str, Any]:
    """Load or switch the active PLaMo 3 Translate MLX model ('0.8b', '2b', '8b')."""
    _, _, _, translation_svc = _get_services()
    active_model, load_time = await asyncio.to_thread(
        translation_svc.switch_model, model
    )
    return {"active_model": active_model, "load_time_s": load_time}


@mcp.tool()
async def transcribe_youtube(
    url: str,
    model: str = DEFAULT_MODEL,
    language: str = DEFAULT_LANGUAGE,
    traditional_chinese: bool = True,
    translate_to: str | None = None,
    translate_model: str | None = None,
) -> dict[str, Any]:
    """Download YouTube audio as 16kHz WAV, transcribe with MLX, and optionally translate."""
    download_svc, model_svc, transcript_svc, translation_svc = _get_services()

    wav_path, title = await asyncio.to_thread(download_svc.download_youtube_audio, url)
    payload = await asyncio.to_thread(
        model_svc.transcribe,
        wav_path,
        model,
        language,
        True,
        True,
        512,
    )
    payload["title"] = title
    payload["source"] = url
    payload["audio"] = str(wav_path)

    if translate_to:
        tr = await asyncio.to_thread(
            translation_svc.translate,
            payload["text"],
            translate_to,
            language,
            translate_model,
        )
        payload["translate_to"] = translate_to
        payload["translated_text"] = tr["text"]
        payload["translate_time_s"] = tr["translate_time_s"]

    txt_path, json_path, payload = await asyncio.to_thread(
        transcript_svc.postprocess_and_save,
        wav_path.stem,
        payload,
        language,
        traditional_chinese,
    )
    return {
        "title": title,
        "model": payload["model"],
        "language": payload["language"],
        "text": payload["text"],
        "translated_text": payload.get("translated_text"),
        "translate_to": payload.get("translate_to"),
        "load_time_s": payload["load_time_s"],
        "infer_time_s": payload["infer_time_s"],
        "translate_time_s": payload.get("translate_time_s"),
        "txt_path": str(txt_path),
        "json_path": str(json_path),
    }


@mcp.tool()
async def transcribe_file_srt(
    file_path: str,
    language: str = DEFAULT_LANGUAGE,
    model: str = DEFAULT_MODEL,
    traditional_chinese: bool = True,
    vad_merge_gap_s: float = 0.35,
    vad_max_chunk_s: float = 8.0,
    max_chars: int = 42,
) -> dict[str, Any]:
    """Convert a local video/audio file (e.g. .mp4, .mov, .mp3, .wav) to 16kHz WAV and generate a single-language .srt subtitle file."""
    download_svc, model_svc, transcript_svc, _ = _get_services()

    src_path = Path(file_path).expanduser().resolve()
    if not src_path.exists():
        raise FileNotFoundError(f"找不到檔案: {src_path}")

    wav_path = src_path
    if src_path.suffix.lower() != ".wav":
        wav_path = download_svc.download_dir / f"{src_path.stem}_16k.wav"
        await asyncio.to_thread(download_svc.normalize_to_wav, src_path, wav_path)

    payload = await asyncio.to_thread(
        model_svc.transcribe,
        wav_path,
        model,
        language,
        True,
        True,
        512,
        vad_merge_gap_s,
        vad_max_chunk_s,
    )
    payload["title"] = src_path.stem
    payload["source"] = str(src_path)
    payload["audio"] = str(wav_path)

    txt_path, json_path, payload = await asyncio.to_thread(
        transcript_svc.postprocess_and_save,
        src_path.stem,
        payload,
        language,
        traditional_chinese,
    )
    srt_path = await asyncio.to_thread(
        transcript_svc.save_srt,
        src_path.stem,
        payload.get("segments") or [],
        max_chars,
    )
    return {
        "title": src_path.stem,
        "model": payload["model"],
        "language": payload["language"],
        "srt_path": str(srt_path),
        "txt_path": str(txt_path),
        "json_path": str(json_path),
        "segments_count": len(payload.get("segments") or []),
        "load_time_s": payload["load_time_s"],
        "infer_time_s": payload["infer_time_s"],
    }


@mcp.tool()
async def transcribe_file(
    file_path: str,
    model: str = DEFAULT_MODEL,
    language: str = DEFAULT_LANGUAGE,
    traditional_chinese: bool = True,
    translate_to: str | None = None,
    translate_model: str | None = None,
) -> dict[str, Any]:
    """Transcribe a local audio/video file with MLX and optionally translate."""
    download_svc, model_svc, transcript_svc, translation_svc = _get_services()

    src_path = Path(file_path).expanduser().resolve()
    if not src_path.exists():
        raise FileNotFoundError(f"找不到檔案: {src_path}")

    wav_path = src_path
    if src_path.suffix.lower() != ".wav":
        wav_path = download_svc.download_dir / f"{src_path.stem}_16k.wav"
        await asyncio.to_thread(download_svc.normalize_to_wav, src_path, wav_path)

    payload = await asyncio.to_thread(
        model_svc.transcribe,
        wav_path,
        model,
        language,
        True,
        True,
        512,
    )
    payload["title"] = src_path.stem
    payload["source"] = str(src_path)
    payload["audio"] = str(wav_path)

    if translate_to:
        tr = await asyncio.to_thread(
            translation_svc.translate,
            payload["text"],
            translate_to,
            language,
            translate_model,
        )
        payload["translate_to"] = translate_to
        payload["translated_text"] = tr["text"]
        payload["translate_time_s"] = tr["translate_time_s"]

    txt_path, json_path, payload = await asyncio.to_thread(
        transcript_svc.postprocess_and_save,
        src_path.stem,
        payload,
        language,
        traditional_chinese,
    )
    return {
        "title": src_path.stem,
        "model": payload["model"],
        "language": payload["language"],
        "text": payload["text"],
        "translated_text": payload.get("translated_text"),
        "translate_to": payload.get("translate_to"),
        "load_time_s": payload["load_time_s"],
        "infer_time_s": payload["infer_time_s"],
        "translate_time_s": payload.get("translate_time_s"),
        "txt_path": str(txt_path),
        "json_path": str(json_path),
    }


@mcp.tool()
async def translate_text(
    text: str,
    target_lang: str,
    source_lang: str | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    """Translate text to target_lang using PLaMo 3 Translate MLX ('0.8b', '2b', '8b')."""
    _, _, _, translation_svc = _get_services()
    return await asyncio.to_thread(
        translation_svc.translate, text, target_lang, source_lang, model
    )


@mcp.tool()
async def summarize_meeting_file(
    file_path: str,
    title: str | None = None,
    meeting_time: str | None = None,
    model: str = DEFAULT_MODEL,
    language: str = DEFAULT_LANGUAGE,
    traditional_chinese: bool = True,
    llm_model: str | None = None,
    custom_instructions: str | None = None,
) -> dict[str, Any]:
    """Transcribe a local audio/video file and generate structured 5-section meeting notes."""
    src_path = Path(file_path).expanduser().resolve()
    if not src_path.exists():
        raise FileNotFoundError(f"找不到檔案: {src_path}")

    meeting_svc = _get_meeting_service()
    meeting = await asyncio.to_thread(
        meeting_svc.submit_upload,
        source_path=src_path,
        filename=src_path.name,
        title=title,
        meeting_time=meeting_time,
        model=model,
        language=language,
        traditional_chinese=traditional_chinese,
        llm_model=llm_model,
        custom_instructions=custom_instructions,
        source_type="file",
    )
    completed = await asyncio.to_thread(meeting_svc.wait_for_meeting, meeting.meeting_id)
    if completed.status == MeetingStatus.failed:
        raise RuntimeError(completed.error or "Meeting summarization failed")
    return completed.model_dump(mode="json")


@mcp.tool()
async def list_meetings() -> list[dict[str, Any]]:
    """List all persisted meetings ordered newest first."""
    meeting_svc = _get_meeting_service()
    meetings = await asyncio.to_thread(meeting_svc.list_meetings)
    return [m.model_dump(mode="json") for m in meetings]


@mcp.tool()
async def get_meeting(meeting_id: str) -> dict[str, Any]:
    """Get a meeting's status, metadata, raw transcript, and Markdown summary."""
    meeting_svc = _get_meeting_service()
    meeting = await asyncio.to_thread(meeting_svc.get_meeting, meeting_id)
    if meeting is None:
        raise FileNotFoundError(f"找不到會議: {meeting_id}")
    return meeting.model_dump(mode="json")


@mcp.tool()
async def resummarize_meeting(
    meeting_id: str,
    llm_model: str | None = None,
    custom_instructions: str | None = None,
) -> dict[str, Any]:
    """Re-run LLM summarization for a meeting from its saved transcript without re-running ASR."""
    meeting_svc = _get_meeting_service()
    await asyncio.to_thread(
        meeting_svc.resummarize,
        meeting_id,
        llm_model=llm_model,
        custom_instructions=custom_instructions,
    )
    completed = await asyncio.to_thread(meeting_svc.wait_for_meeting, meeting_id)
    if completed.status == MeetingStatus.failed:
        raise RuntimeError(completed.error or "Meeting re-summarization failed")
    return completed.model_dump(mode="json")


@mcp.tool()
async def update_meeting(
    meeting_id: str,
    title: str | None = None,
    summary: str | None = None,
    transcript: str | None = None,
) -> dict[str, Any]:
    """Update a meeting's title, Markdown summary, or raw transcript and persist to disk."""
    meeting_svc = _get_meeting_service()
    updated = await asyncio.to_thread(
        meeting_svc.update_meeting,
        meeting_id,
        title=title,
        summary=summary,
        transcript=transcript,
    )
    return updated.model_dump(mode="json")


if __name__ == "__main__":
    mcp.run()
