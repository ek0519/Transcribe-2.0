"""Pydantic schemas for request and response payloads."""

from datetime import datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class JobStatus(str, Enum):
    queued = "queued"
    downloading = "downloading"
    transcribing = "transcribing"
    completed = "completed"
    failed = "failed"


class YouTubeInfoRequest(BaseModel):
    url: str = Field(..., description="YouTube 影片網址")


class YouTubeInfoResponse(BaseModel):
    video_id: str
    title: str
    duration: str | None = None
    language: str | None = None


class YouTubeJobRequest(BaseModel):
    url: str = Field(..., description="YouTube 影片網址")
    model: str = Field("2b", description="模型別名 (2b, nano, 2b-8bit, nano-8bit) 或 HF ID")
    language: str = Field("zh", description="語言代碼，例如 zh, en, ja, ko")
    punctuation: bool = Field(True, description="是否輸出標點符號")
    vad: bool = Field(True, description="是否啟用 VAD 分段（長音檔建議開啟）")
    max_tokens: int = Field(512, ge=64, le=4096, description="單段最大輸出 token 數")
    traditional_chinese: bool = Field(True, description="中文模式是否自動轉為台灣繁體中文")
    translate_to: str | None = Field(
        None,
        description="是否翻譯至目標語言（例如 zh-TW, en, ja, ko；留空則不翻譯）",
    )


class JobResponse(BaseModel):
    job_id: str
    status: JobStatus
    source_type: str
    source: str
    title: str | None = None
    model: str
    language: str
    traditional_chinese: bool = True
    translate_to: str | None = None
    created_at: datetime
    updated_at: datetime
    load_time_s: float | None = None
    infer_time_s: float | None = None
    translate_time_s: float | None = None
    generation_tps: float | None = None
    text: str | None = None
    translated_text: str | None = None
    segments: list[dict[str, Any]] | None = None
    txt_path: str | None = None
    json_path: str | None = None
    error: str | None = None


class ModelSwitchRequest(BaseModel):
    model: str = Field(..., description="目標模型別名 (2b, nano, 2b-8bit, nano-8bit) 或 HF ID")


class ModelSwitchResponse(BaseModel):
    active_model: str
    load_time_s: float


class HealthResponse(BaseModel):
    status: str
    active_model: str | None
    available_aliases: dict[str, str]
