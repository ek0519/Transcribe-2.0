"""FastAPI application entrypoint."""

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from scalar_fastapi import get_scalar_api_reference

from app.config import (
    CORS_ORIGINS,
    MEETING_LLM_API_KEY,
    MEETING_LLM_BASE_URL,
    MEETING_LLM_MODEL,
)
from app.mcp import bind_services, mcp
from app.routers import jobs, meetings, system, ws
from app.services.download_service import DownloadService
from app.services.job_service import JobService
from app.services.meeting_service import MeetingService
from app.services.meeting_summary_service import MeetingSummaryService
from app.services.model_service import ModelService
from app.services.obs_stream_service import ObsStreamService
from app.services.srt_proofread_service import SrtProofreadService
from app.services.subtitle_broadcaster import SubtitleBroadcaster
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

mcp_app = mcp.http_app(path="/")


@asynccontextmanager
async def lifespan(app: FastAPI):
    download_service = DownloadService()
    model_service = ModelService()
    transcript_service = TranscriptService()
    translation_service = TranslationService()
    subtitle_broadcaster = SubtitleBroadcaster()
    obs_stream_service = ObsStreamService(
        model_service, transcript_service, translation_service, subtitle_broadcaster
    )
    srt_proofread_service = SrtProofreadService(
        base_url=MEETING_LLM_BASE_URL,
        api_key=MEETING_LLM_API_KEY,
        default_model=MEETING_LLM_MODEL,
    )
    job_service = JobService(
        download_service,
        model_service,
        transcript_service,
        translation_service,
        srt_proofread_service=srt_proofread_service,
    )
    meeting_summary_service = MeetingSummaryService(
        base_url=MEETING_LLM_BASE_URL,
        api_key=MEETING_LLM_API_KEY,
        default_model=MEETING_LLM_MODEL,
    )
    meeting_service = MeetingService(
        download_service=download_service,
        model_service=model_service,
        transcript_service=transcript_service,
        summary_service=meeting_summary_service,
    )

    bind_services(
        download_service,
        model_service,
        transcript_service,
        translation_service,
        meeting_service=meeting_service,
        srt_proofread_service=srt_proofread_service,
    )

    app.state.download_service = download_service
    app.state.model_service = model_service
    app.state.transcript_service = transcript_service
    app.state.translation_service = translation_service
    app.state.subtitle_broadcaster = subtitle_broadcaster
    app.state.obs_stream_service = obs_stream_service
    app.state.job_service = job_service
    app.state.srt_proofread_service = srt_proofread_service
    app.state.meeting_summary_service = meeting_summary_service
    app.state.meeting_service = meeting_service
    try:
        async with mcp_app.lifespan(app):
            yield
    finally:
        obs_stream_service.stop()
        job_service.shutdown()
        meeting_service.shutdown()


app = FastAPI(
    title="Cohere Transcribe 2.0 MLX API",
    description="Local Apple Silicon (MLX) speech-to-text, YouTube transcription, and translation API.",
    version="1.0.0",
    docs_url=None,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(system.router)
app.include_router(jobs.router)
app.include_router(meetings.router)
app.include_router(ws.router)
app.mount("/mcp", mcp_app)


@app.get("/docs", include_in_schema=False)
def scalar_docs() -> HTMLResponse:
    return get_scalar_api_reference(
        openapi_url=app.openapi_url,
        title=f"{app.title} - API Reference",
    )
