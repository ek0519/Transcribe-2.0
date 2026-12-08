"""System, health, YouTube info, and model management endpoints."""

from fastapi import APIRouter, HTTPException, Request

from app.config import MODEL_ALIASES
from app.schemas import (
    HealthResponse,
    ModelSwitchRequest,
    ModelSwitchResponse,
    YouTubeInfoRequest,
    YouTubeInfoResponse,
)

router = APIRouter(prefix="/api/v1", tags=["system"])


@router.get("/health", response_model=HealthResponse)
def health(request: Request) -> HealthResponse:
    model_service = request.app.state.model_service
    return HealthResponse(
        status="ok",
        active_model=model_service.active_model_id,
        available_aliases=MODEL_ALIASES,
    )


@router.post("/models/switch", response_model=ModelSwitchResponse)
def switch_model(req: ModelSwitchRequest, request: Request) -> ModelSwitchResponse:
    model_service = request.app.state.model_service
    try:
        active_model, load_time = model_service.switch_model(req.model)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return ModelSwitchResponse(active_model=active_model, load_time_s=load_time)


@router.post("/youtube/info", response_model=YouTubeInfoResponse)
def youtube_info(req: YouTubeInfoRequest, request: Request) -> YouTubeInfoResponse:
    download_service = request.app.state.download_service
    try:
        info = download_service.fetch_youtube_info(req.url)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"無法取得 YouTube 資訊: {exc}") from exc
    return YouTubeInfoResponse(**info)
