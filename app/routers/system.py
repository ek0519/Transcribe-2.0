"""System, health, YouTube info, and model management endpoints."""

import asyncio
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from app.config import MODEL_ALIASES, TRANSLATE_MODEL_ALIASES
from app.schemas import (
    HealthResponse,
    ModelSwitchRequest,
    ModelSwitchResponse,
    TranscriptProofreadRequest,
    TranscriptProofreadResponse,
    YouTubeInfoRequest,
    YouTubeInfoResponse,
)

router = APIRouter(prefix="/api/v1", tags=["system"])


@router.get("/health", response_model=HealthResponse)
def health(request: Request) -> HealthResponse:
    model_service = request.app.state.model_service
    translation_service = getattr(request.app.state, "translation_service", None)
    return HealthResponse(
        status="ok",
        active_model=model_service.active_model_id,
        available_aliases=MODEL_ALIASES,
        active_translate_model=translation_service.model_id if translation_service else None,
        available_translate_aliases=TRANSLATE_MODEL_ALIASES,
    )


@router.post("/models/switch", response_model=ModelSwitchResponse)
def switch_model(req: ModelSwitchRequest, request: Request) -> ModelSwitchResponse:
    model_service = request.app.state.model_service
    try:
        active_model, load_time = model_service.switch_model(req.model)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return ModelSwitchResponse(active_model=active_model, load_time_s=load_time)


@router.post("/models/translate/switch", response_model=ModelSwitchResponse)
def switch_translate_model(
    req: ModelSwitchRequest, request: Request
) -> ModelSwitchResponse:
    translation_service = request.app.state.translation_service
    try:
        active_model, load_time = translation_service.switch_model(req.model)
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


@router.post("/transcripts/proofread", response_model=TranscriptProofreadResponse)
def proofread_transcript_endpoint(
    req: TranscriptProofreadRequest, request: Request
) -> TranscriptProofreadResponse:
    """Proofread (and optionally translate) raw transcript text into structured Markdown."""
    pr_service = request.app.state.srt_proofread_service
    try:
        res = pr_service.proofread_transcript(
            req.text,
            title=req.title,
            language=req.language,
            target_lang=req.target_lang,
            llm_model=req.llm_model,
            custom_instructions=req.custom_instructions,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"潤稿失敗: {exc}") from exc
    return TranscriptProofreadResponse(**res)


class ObsStreamStartRequest(BaseModel):
    udp_url: str = "udp://0.0.0.0:9001"
    model: str = "2b"
    language: str = "zh"
    traditional_chinese: bool = True
    translate_to: str | None = None
    translate_model: str | None = None


class ObsStreamConfigRequest(BaseModel):
    model: str | None = None
    language: str | None = None
    traditional_chinese: bool | None = None
    translate_to: str | None = None
    translate_model: str | None = None


@router.get("/obs/stream/status")
def obs_stream_status(request: Request) -> dict[str, Any]:
    return request.app.state.obs_stream_service.status()


@router.post("/obs/stream/start")
async def obs_stream_start(
    req: ObsStreamStartRequest, request: Request
) -> dict[str, Any]:
    obs_service = request.app.state.obs_stream_service
    loop = asyncio.get_running_loop()
    try:
        return obs_service.start(
            loop=loop,
            udp_url=req.udp_url,
            model=req.model,
            language=req.language,
            traditional_chinese=req.traditional_chinese,
            translate_to=req.translate_to,
            translate_model=req.translate_model,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"無法啟動 OBS 串流接收: {exc}") from exc


@router.post("/obs/stream/config")
def obs_stream_config(
    req: ObsStreamConfigRequest, request: Request
) -> dict[str, Any]:
    obs_service = request.app.state.obs_stream_service
    return obs_service.update_config(
        model=req.model,
        language=req.language,
        traditional_chinese=req.traditional_chinese,
        translate_to=req.translate_to,
        clear_translate=req.translate_to is None,
        translate_model=req.translate_model,
    )


@router.post("/obs/stream/stop")
def obs_stream_stop(request: Request) -> dict[str, Any]:
    return request.app.state.obs_stream_service.stop()


@router.post("/obs/stream/clear")
async def obs_stream_clear(request: Request) -> dict[str, str]:
    await request.app.state.subtitle_broadcaster.broadcast({"type": "clear"})
    return {"status": "ok"}
