"""FastMCP server reusing app/services/ for YouTube download, MLX ASR, translation, and meetings."""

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
    MODEL_ALIASES,
    TRANSLATE_MODEL_ALIASES,
)
from app.schemas import MeetingStatus
from app.services.download_service import DownloadService
from app.services.meeting_service import MeetingService
from app.services.meeting_summary_service import MeetingSummaryService
from app.services.model_service import ModelService
from app.services.srt_proofread_service import SrtProofreadService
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
    srt_proofread_service: SrtProofreadService | None = None,
) -> None:
    _services.update(
        download=download_service,
        model=model_service,
        transcript=transcript_service,
        translation=translation_service,
    )
    if meeting_service is not None:
        _services["meeting"] = meeting_service
    if srt_proofread_service is not None:
        _services["srt_proofread"] = srt_proofread_service


def _get_services() -> tuple[
    DownloadService, ModelService, TranscriptService, TranslationService
]:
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
    if "meeting" not in _services:
        dl, mdl, tr, _ = _get_services()
        _services["meeting"] = MeetingService(
            download_service=dl,
            model_service=mdl,
            transcript_service=tr,
            summary_service=MeetingSummaryService(
                base_url=MEETING_LLM_BASE_URL,
                api_key=MEETING_LLM_API_KEY,
                default_model=MEETING_LLM_MODEL,
            ),
        )
    return _services["meeting"]


def _get_srt_proofread_service() -> SrtProofreadService:
    if "srt_proofread" not in _services:
        _services["srt_proofread"] = SrtProofreadService(
            base_url=MEETING_LLM_BASE_URL,
            api_key=MEETING_LLM_API_KEY,
            default_model=MEETING_LLM_MODEL,
        )
    return _services["srt_proofread"]


async def _prepare_local_wav(file_path: str, download_svc: DownloadService) -> tuple[Path, Path]:
    src = Path(file_path).expanduser().resolve()
    if not src.exists():
        raise FileNotFoundError(f"找不到檔案: {src}")
    if src.suffix.lower() == ".wav":
        return src, src
    wav = download_svc.download_dir / f"{src.stem}_16k.wav"
    await asyncio.to_thread(download_svc.normalize_to_wav, src, wav)
    return src, wav


async def _transcribe_and_save(
    *,
    wav_path: Path,
    title: str,
    source: str,
    stem: str,
    model: str,
    language: str,
    traditional_chinese: bool,
    translate_to: str | None = None,
    translate_model: str | None = None,
    vad_merge_gap_s: float | None = None,
    vad_max_chunk_s: float | None = None,
    max_chars: int | None = None,
    proofread: bool = True,
    llm_model: str | None = None,
) -> dict[str, Any]:
    _, model_svc, transcript_svc, translation_svc = _get_services()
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
    payload.update({"title": title, "source": source, "audio": str(wav_path)})

    if translate_to:
        tr = await asyncio.to_thread(
            translation_svc.translate, payload["text"], translate_to, language, translate_model
        )
        payload["translate_to"] = translate_to
        payload["translated_text"] = tr["text"]
        payload["translate_time_s"] = tr["translate_time_s"]

    txt_path, json_path, payload = await asyncio.to_thread(
        transcript_svc.postprocess_and_save, stem, payload, language, traditional_chinese
    )

    if max_chars is not None:
        srt_path = await asyncio.to_thread(
            transcript_svc.save_srt, stem, payload.get("segments") or [], max_chars
        )
        cleaned_srt_path: str | None = None
        proofread_time_s: float | None = None
        if proofread:
            pr_svc = _get_srt_proofread_service()
            pr = await asyncio.to_thread(
                pr_svc.proofread_srt,
                srt_path.read_text(encoding="utf-8"),
                language=language,
                llm_model=llm_model,
            )
            if pr is not None:
                cpath = srt_path.with_suffix(".cleaned.srt")
                cpath.write_text(pr["srt_text"], encoding="utf-8")
                cleaned_srt_path = str(cpath)
                proofread_time_s = pr["proofread_time_s"]
        return {
            "title": title,
            "model": payload["model"],
            "language": payload["language"],
            "srt_path": str(srt_path),
            "cleaned_srt_path": cleaned_srt_path,
            "proofread_time_s": proofread_time_s,
            "txt_path": str(txt_path),
            "json_path": str(json_path),
            "segments_count": len(payload.get("segments") or []),
            "load_time_s": payload["load_time_s"],
            "infer_time_s": payload["infer_time_s"],
        }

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
async def get_youtube_info(url: str) -> dict[str, str | None]:
    """Fetch YouTube video ID, title, duration, and language without downloading."""
    dl, _, _, _ = _get_services()
    return await asyncio.to_thread(dl.fetch_youtube_info, url)


@mcp.tool()
async def list_models() -> dict[str, Any]:
    """List available MLX ASR and translation model aliases and currently loaded models."""
    _, model_svc, _, tr_svc = _get_services()
    return {
        "active_asr_model": model_svc.active_model_id,
        "available_asr_aliases": MODEL_ALIASES,
        "translation_model": tr_svc.model_id,
        "available_translate_aliases": TRANSLATE_MODEL_ALIASES,
    }


@mcp.tool()
async def switch_model(model: str = DEFAULT_MODEL) -> dict[str, Any]:
    """Load or switch the active MLX ASR model (e.g. '2b', 'nano')."""
    _, model_svc, _, _ = _get_services()
    active_model, load_time = await asyncio.to_thread(model_svc.switch_model, model)
    return {"active_model": active_model, "load_time_s": load_time}


@mcp.tool()
async def switch_translate_model(model: str = DEFAULT_TRANSLATE_MODEL_ALIAS) -> dict[str, Any]:
    """Load or switch the active PLaMo 3 Translate MLX model ('0.8b', '2b', '8b')."""
    _, _, _, tr_svc = _get_services()
    active_model, load_time = await asyncio.to_thread(tr_svc.switch_model, model)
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
    dl, _, _, _ = _get_services()
    wav_path, title = await asyncio.to_thread(dl.download_youtube_audio, url)
    return await _transcribe_and_save(
        wav_path=wav_path,
        title=title,
        source=url,
        stem=wav_path.stem,
        model=model,
        language=language,
        traditional_chinese=traditional_chinese,
        translate_to=translate_to,
        translate_model=translate_model,
    )


@mcp.tool()
async def transcribe_file_srt(
    file_path: str,
    language: str = DEFAULT_LANGUAGE,
    model: str = DEFAULT_MODEL,
    traditional_chinese: bool = True,
    vad_merge_gap_s: float = 0.35,
    vad_max_chunk_s: float = 8.0,
    max_chars: int = 42,
    proofread: bool = True,
    llm_model: str | None = None,
) -> dict[str, Any]:
    """Convert a local video/audio file to 16kHz WAV, generate .srt, and optionally LLM-proofread when configured."""
    dl, _, _, _ = _get_services()
    src, wav = await _prepare_local_wav(file_path, dl)
    return await _transcribe_and_save(
        wav_path=wav,
        title=src.stem,
        source=str(src),
        stem=src.stem,
        model=model,
        language=language,
        traditional_chinese=traditional_chinese,
        vad_merge_gap_s=vad_merge_gap_s,
        vad_max_chunk_s=vad_max_chunk_s,
        max_chars=max_chars,
        proofread=proofread,
        llm_model=llm_model,
    )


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
    dl, _, _, _ = _get_services()
    src, wav = await _prepare_local_wav(file_path, dl)
    return await _transcribe_and_save(
        wav_path=wav,
        title=src.stem,
        source=str(src),
        stem=src.stem,
        model=model,
        language=language,
        traditional_chinese=traditional_chinese,
        translate_to=translate_to,
        translate_model=translate_model,
    )


@mcp.tool()
async def translate_text(
    text: str,
    target_lang: str,
    source_lang: str | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    """Translate text to target_lang using PLaMo 3 Translate MLX ('0.8b', '2b', '8b')."""
    _, _, _, tr_svc = _get_services()
    return await asyncio.to_thread(tr_svc.translate, text, target_lang, source_lang, model)


@mcp.tool()
async def proofread_transcript(
    text: str | None = None,
    file_path: str | None = None,
    title: str | None = None,
    language: str = DEFAULT_LANGUAGE,
    target_lang: str | None = None,
    llm_model: str | None = None,
    custom_instructions: str | None = None,
    save_output: bool = False,
) -> dict[str, Any]:
    """Proofread (and optionally translate) a raw transcript into structured Markdown using the configured OpenAI-compatible LLM.

    Provide either `text` or `file_path`. When `file_path` is provided and `save_output=True`,
    also writes `<stem>.proofread.md` next to the source file.
    """
    if (not text or not text.strip()) and not file_path:
        raise ValueError("必須提供 text 或 file_path")

    src_path: Path | None = None
    raw_text = text or ""
    if file_path:
        src_path = Path(file_path).expanduser().resolve()
        if not src_path.exists():
            raise FileNotFoundError(f"找不到檔案: {src_path}")
        raw_text = src_path.read_text(encoding="utf-8")
        if not title:
            title = src_path.stem

    pr_svc = _get_srt_proofread_service()
    res = await asyncio.to_thread(
        pr_svc.proofread_transcript,
        raw_text,
        title=title,
        language=language,
        target_lang=target_lang,
        llm_model=llm_model,
        custom_instructions=custom_instructions,
    )
    output_path: str | None = None
    if save_output and src_path is not None:
        out = src_path.with_suffix(".proofread.md")
        out.write_text(res["text"], encoding="utf-8")
        output_path = str(out)
    return {**res, "output_path": output_path}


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
    src = Path(file_path).expanduser().resolve()
    if not src.exists():
        raise FileNotFoundError(f"找不到檔案: {src}")
    svc = _get_meeting_service()
    meeting = await asyncio.to_thread(
        svc.submit_upload,
        source_path=src,
        filename=src.name,
        title=title,
        meeting_time=meeting_time,
        model=model,
        language=language,
        traditional_chinese=traditional_chinese,
        llm_model=llm_model,
        custom_instructions=custom_instructions,
        source_type="file",
    )
    done = await asyncio.to_thread(svc.wait_for_meeting, meeting.meeting_id)
    if done.status == MeetingStatus.failed:
        raise RuntimeError(done.error or "Meeting summarization failed")
    return done.model_dump(mode="json")


@mcp.tool()
async def list_meetings() -> list[dict[str, Any]]:
    """List all persisted meetings ordered newest first."""
    return [m.model_dump(mode="json") for m in await asyncio.to_thread(_get_meeting_service().list_meetings)]


@mcp.tool()
async def get_meeting(meeting_id: str) -> dict[str, Any]:
    """Get a meeting's status, metadata, raw transcript, and Markdown summary."""
    meeting = await asyncio.to_thread(_get_meeting_service().get_meeting, meeting_id)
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
    svc = _get_meeting_service()
    await asyncio.to_thread(
        svc.resummarize, meeting_id, llm_model=llm_model, custom_instructions=custom_instructions
    )
    done = await asyncio.to_thread(svc.wait_for_meeting, meeting_id)
    if done.status == MeetingStatus.failed:
        raise RuntimeError(done.error or "Meeting re-summarization failed")
    return done.model_dump(mode="json")


@mcp.tool()
async def update_meeting(
    meeting_id: str,
    title: str | None = None,
    summary: str | None = None,
    transcript: str | None = None,
) -> dict[str, Any]:
    """Update a meeting's title, Markdown summary, or raw transcript and persist to disk."""
    updated = await asyncio.to_thread(
        _get_meeting_service().update_meeting,
        meeting_id,
        title=title,
        summary=summary,
        transcript=transcript,
    )
    return updated.model_dump(mode="json")


if __name__ == "__main__":
    mcp.run()
