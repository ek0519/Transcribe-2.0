"""FastAPI application entrypoint."""

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse, HTMLResponse
from scalar_fastapi import get_scalar_api_reference

from app.mcp import bind_services, mcp
from app.routers import jobs, system, ws
from app.services.download_service import DownloadService
from app.services.job_service import JobService
from app.services.model_service import ModelService
from app.services.obs_stream_service import ObsStreamService
from app.services.subtitle_broadcaster import SubtitleBroadcaster
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

STATIC_DIR = Path(__file__).resolve().parent / "static"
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
    job_service = JobService(
        download_service, model_service, transcript_service, translation_service
    )

    bind_services(
        download_service, model_service, transcript_service, translation_service
    )

    app.state.download_service = download_service
    app.state.model_service = model_service
    app.state.transcript_service = transcript_service
    app.state.translation_service = translation_service
    app.state.subtitle_broadcaster = subtitle_broadcaster
    app.state.obs_stream_service = obs_stream_service
    app.state.job_service = job_service
    try:
        async with mcp_app.lifespan(app):
            yield
    finally:
        obs_stream_service.stop()
        job_service.shutdown()


app = FastAPI(
    title="Cohere Transcribe 2.0 MLX API",
    description="Local Apple Silicon (MLX) speech-to-text, YouTube transcription, and translation API.",
    version="1.0.0",
    docs_url=None,
    lifespan=lifespan,
)

app.include_router(system.router)
app.include_router(jobs.router)
app.include_router(ws.router)
app.mount("/mcp", mcp_app)


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/obs", include_in_schema=False)
def obs_overlay() -> FileResponse:
    return FileResponse(STATIC_DIR / "obs.html")


@app.get("/subtitles", include_in_schema=False)
def subtitles_page() -> FileResponse:
    return FileResponse(STATIC_DIR / "subtitles.html")


@app.get("/docs", include_in_schema=False)
def scalar_docs() -> HTMLResponse:
    return get_scalar_api_reference(
        openapi_url=app.openapi_url,
        title=f"{app.title} - API Reference",
    )
