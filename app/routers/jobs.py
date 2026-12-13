"""Transcription job submission, status polling, and download endpoints."""

from pathlib import Path
import shutil
import uuid

from fastapi import APIRouter, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse

from app.config import DOWNLOAD_DIR
from app.schemas import JobResponse, JobStatus, YouTubeJobRequest
from app.services.download_service import sanitize_filename

router = APIRouter(prefix="/api/v1/jobs", tags=["jobs"])


@router.post("/youtube", response_model=JobResponse)
def create_youtube_job(req: YouTubeJobRequest, request: Request) -> JobResponse:
    job_service = request.app.state.job_service
    return job_service.submit_youtube_job(req)


@router.post("/upload/srt", response_model=JobResponse)
def create_upload_srt_job(
    request: Request,
    file: UploadFile = File(...),
    language: str = Form("zh"),
    model: str = Form("2b"),
    traditional_chinese: bool = Form(True),
    vad_merge_gap_s: float = Form(0.35),
    vad_max_chunk_s: float = Form(8.0),
    max_chars: int = Form(42),
    proofread: bool = Form(True),
    llm_model: str | None = Form(None),
) -> JobResponse:
    """Upload a video/audio file, extract 16kHz WAV, generate .srt, and optionally LLM-proofread when configured."""
    filename = file.filename or "upload.mp4"
    safe_name = sanitize_filename(Path(filename).stem) + (Path(filename).suffix or ".mp4")
    raw_path = DOWNLOAD_DIR / f"upload_{uuid.uuid4().hex[:8]}_{safe_name}"
    with raw_path.open("wb") as buf:
        shutil.copyfileobj(file.file, buf)

    job_service = request.app.state.job_service
    return job_service.submit_upload_srt_job(
        raw_path=raw_path,
        filename=filename,
        model=model,
        language=language,
        traditional_chinese=traditional_chinese,
        vad_merge_gap_s=vad_merge_gap_s,
        vad_max_chunk_s=vad_max_chunk_s,
        max_chars=max_chars,
        proofread=proofread,
        llm_model=llm_model,
    )


@router.post("/upload", response_model=JobResponse)
def create_upload_job(
    request: Request,
    file: UploadFile = File(...),
    model: str = Form("2b"),
    language: str = Form("zh"),
    punctuation: bool = Form(True),
    vad: bool = Form(True),
    max_tokens: int = Form(512),
    traditional_chinese: bool = Form(True),
    translate_to: str | None = Form(None),
    translate_model: str | None = Form(None),
) -> JobResponse:
    filename = file.filename or "upload.wav"
    safe_name = sanitize_filename(Path(filename).stem) + Path(filename).suffix
    raw_path = DOWNLOAD_DIR / f"upload_{uuid.uuid4().hex[:8]}_{safe_name}"
    with raw_path.open("wb") as buf:
        shutil.copyfileobj(file.file, buf)

    job_service = request.app.state.job_service
    return job_service.submit_upload_job(
        raw_path=raw_path,
        filename=filename,
        model=model,
        language=language,
        punctuation=punctuation,
        vad=vad,
        max_tokens=max_tokens,
        traditional_chinese=traditional_chinese,
        translate_to=translate_to,
        translate_model=translate_model,
    )


@router.get("", response_model=list[JobResponse])
def list_jobs(request: Request) -> list[JobResponse]:
    return request.app.state.job_service.list_jobs()


@router.get("/{job_id}", response_model=JobResponse)
def get_job(job_id: str, request: Request) -> JobResponse:
    job = request.app.state.job_service.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="找不到指定的任務")
    return job


@router.get("/{job_id}/download")
def download_job_output(
    job_id: str,
    request: Request,
    format: str = Query("txt", pattern="^(txt|json|srt|cleaned_srt)$"),
) -> FileResponse:
    job = request.app.state.job_service.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="找不到指定的任務")
    if job.status != JobStatus.completed:
        raise HTTPException(status_code=409, detail=f"任務尚未完成 (目前狀態: {job.status})")

    target_map = {
        "txt": job.txt_path,
        "json": job.json_path,
        "srt": job.srt_path,
        "cleaned_srt": job.cleaned_srt_path,
    }
    target = target_map.get(format)
    if not target or not Path(target).exists():
        raise HTTPException(status_code=404, detail="輸出檔案不存在")

    return FileResponse(path=target, filename=Path(target).name)
