"""FastAPI application entrypoint."""

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse

from app.routers import jobs, system, ws
from app.services.download_service import DownloadService
from app.services.job_service import JobService
from app.services.model_service import ModelService
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

STATIC_DIR = Path(__file__).resolve().parent / "static"


@asynccontextmanager
async def lifespan(app: FastAPI):
    download_service = DownloadService()
    model_service = ModelService()
    transcript_service = TranscriptService()
    translation_service = TranslationService()
    job_service = JobService(
        download_service, model_service, transcript_service, translation_service
    )

    app.state.download_service = download_service
    app.state.model_service = model_service
    app.state.transcript_service = transcript_service
    app.state.translation_service = translation_service
    app.state.job_service = job_service
    try:
        yield
    finally:
        job_service.shutdown()


app = FastAPI(
    title="Cohere Transcribe 2.0 MLX API",
    description="YouTube 下載轉音檔與本地 MLX (Cohere Transcribe 2.0) 語音轉文字服務",
    version="1.0.0",
    lifespan=lifespan,
)

app.include_router(system.router)
app.include_router(jobs.router)
app.include_router(ws.router)


@app.get("/", include_in_schema=False)
def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")
