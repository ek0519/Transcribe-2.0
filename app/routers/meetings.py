"""Meeting recording, chunked upload, AI summarization, and history endpoints."""

from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse

from app.schemas import (
    LLMModelsResponse,
    MeetingResponse,
    MeetingSummarizeRequest,
    MeetingUpdateRequest,
)
from app.services.meeting_service import (
    MeetingConflictError,
    MeetingNotFoundError,
    MeetingService,
    MeetingValidationError,
)

router = APIRouter(prefix="/api/v1/meetings", tags=["meetings"])


def _get_meeting_service(request: Request) -> MeetingService:
    return request.app.state.meeting_service


@router.post("/upload", response_model=MeetingResponse)
def upload_meeting_audio(
    request: Request,
    file: UploadFile = File(...),
    title: str | None = Form(None),
    meeting_time: str | None = Form(None),
    model: str = Form("2b"),
    language: str = Form("zh"),
    traditional_chinese: bool = Form(True),
    llm_model: str | None = Form(None),
    custom_instructions: str | None = Form(None),
) -> MeetingResponse:
    """Upload a complete meeting audio/video file and queue async ASR + summarization."""
    svc = _get_meeting_service(request)
    try:
        return svc.submit_upload(
            file_obj=file.file,
            filename=file.filename or "upload.wav",
            title=title,
            meeting_time=meeting_time,
            model=model,
            language=language,
            traditional_chinese=traditional_chinese,
            llm_model=llm_model,
            custom_instructions=custom_instructions,
        )
    except MeetingValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/chunks", response_model=MeetingResponse)
def upload_meeting_chunk(
    request: Request,
    meeting_id: str = Form(...),
    chunk_index: int = Form(..., ge=0),
    is_final: bool = Form(False),
    file: UploadFile | None = File(None),
    title: str | None = Form(None),
    meeting_time: str | None = Form(None),
    model: str | None = Form(None),
    language: str | None = Form(None),
    traditional_chinese: bool | None = Form(None),
    llm_model: str | None = Form(None),
    custom_instructions: str | None = Form(None),
) -> MeetingResponse:
    """Idempotently persist an audio chunk and trigger merge + ASR + summary on is_final=true."""
    svc = _get_meeting_service(request)
    chunk_bytes = file.file.read() if file is not None else None
    try:
        return svc.upload_chunk(
            meeting_id=meeting_id,
            chunk_index=chunk_index,
            is_final=is_final,
            chunk_bytes=chunk_bytes,
            title=title,
            meeting_time=meeting_time,
            model=model,
            language=language,
            traditional_chinese=traditional_chinese,
            llm_model=llm_model,
            custom_instructions=custom_instructions,
        )
    except MeetingValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except MeetingConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/llm-models", response_model=LLMModelsResponse)
def list_meeting_llm_models(request: Request) -> LLMModelsResponse:
    """Return available OpenAI-compatible LLM models without exposing API keys."""
    svc = _get_meeting_service(request)
    return LLMModelsResponse(**svc.list_llm_models())


@router.get("", response_model=list[MeetingResponse])
def list_meetings(request: Request) -> list[MeetingResponse]:
    """List all persisted meetings ordered newest first."""
    svc = _get_meeting_service(request)
    return svc.list_meetings()


@router.get("/{meeting_id}", response_model=MeetingResponse)
def get_meeting(meeting_id: str, request: Request) -> MeetingResponse:
    """Fetch meeting status, metadata, raw transcript, and Markdown summary."""
    meeting = _get_meeting_service(request).get_meeting(meeting_id)
    if meeting is None:
        raise HTTPException(status_code=404, detail="找不到指定的會議")
    return meeting


@router.get("/{meeting_id}/download")
def download_meeting_output(
    meeting_id: str,
    request: Request,
    format: str = Query("md", pattern="^(md|txt)$"),
) -> FileResponse:
    """Download the meeting summary (.md) or raw transcript (.txt)."""
    svc = _get_meeting_service(request)
    try:
        path, filename = svc.get_download_path(meeting_id, format)
    except MeetingNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MeetingConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except MeetingValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    media_type = "text/markdown; charset=utf-8" if format == "md" else "text/plain; charset=utf-8"
    return FileResponse(path=path, filename=filename, media_type=media_type)


@router.post("/{meeting_id}/summarize", response_model=MeetingResponse)
def resummarize_meeting(
    meeting_id: str,
    request: Request,
    req: MeetingSummarizeRequest | None = None,
) -> MeetingResponse:
    """Re-run LLM summarization from the saved transcript without re-running ASR."""
    svc = _get_meeting_service(request)
    payload = req or MeetingSummarizeRequest()
    try:
        return svc.resummarize(
            meeting_id,
            llm_model=payload.llm_model,
            custom_instructions=payload.custom_instructions,
        )
    except MeetingNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MeetingConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.patch("/{meeting_id}", response_model=MeetingResponse)
def update_meeting(
    meeting_id: str,
    req: MeetingUpdateRequest,
    request: Request,
) -> MeetingResponse:
    """Update a meeting's title, Markdown summary, or raw transcript on disk."""
    svc = _get_meeting_service(request)
    try:
        return svc.update_meeting(
            meeting_id,
            title=req.title,
            summary=req.summary,
            transcript=req.transcript,
        )
    except MeetingNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MeetingConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.delete("/{meeting_id}")
def delete_meeting(meeting_id: str, request: Request) -> dict[str, Any]:
    """Delete a meeting's persisted directory and metadata."""
    svc = _get_meeting_service(request)
    try:
        svc.delete_meeting(meeting_id)
    except MeetingNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MeetingConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"deleted": True, "meeting_id": meeting_id}
