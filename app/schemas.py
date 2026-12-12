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
    url: str = Field(..., description="YouTube video URL")


class YouTubeInfoResponse(BaseModel):
    video_id: str
    title: str
    duration: str | None = None
    language: str | None = None


class YouTubeJobRequest(BaseModel):
    url: str = Field(..., description="YouTube video URL")
    model: str = Field("2b", description="Model alias (2b, nano, 2b-8bit, nano-8bit) or Hugging Face repo ID")
    language: str = Field("zh", description="Spoken language code (e.g. zh, en, ja, ko)")
    punctuation: bool = Field(True, description="Enable punctuation in transcript")
    vad: bool = Field(True, description="Enable VAD segmentation (recommended for long audio)")
    max_tokens: int = Field(512, ge=64, le=4096, description="Max output tokens per segment")
    traditional_chinese: bool = Field(True, description="Convert Chinese output to Traditional Chinese (OpenCC s2tw)")
    translate_to: str | None = Field(
        None,
        description="Optional target translation language (e.g. zh-TW, en, ja, ko; null to skip)",
    )


class YouTubeSrtRequest(BaseModel):
    url: str = Field(..., description="YouTube video URL")
    language: str = Field("zh", description="Spoken language code (e.g. zh, en, ja, ko)")
    model: str = Field("2b", description="Model alias (2b or nano) or Hugging Face repo ID")
    traditional_chinese: bool = Field(True, description="Convert Chinese output to Traditional Chinese (OpenCC s2tw)")
    vad_merge_gap_s: float = Field(0.35, ge=0.1, le=2.0, description="VAD silence merge gap in seconds")
    vad_max_chunk_s: float = Field(8.0, ge=2.0, le=30.0, description="Max VAD chunk duration in seconds")
    max_chars: int = Field(42, ge=16, le=120, description="Max characters per subtitle cue")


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
    srt_path: str | None = None
    error: str | None = None


class ModelSwitchRequest(BaseModel):
    model: str = Field(..., description="Target model alias (2b, nano, 2b-8bit, nano-8bit) or Hugging Face repo ID")


class ModelSwitchResponse(BaseModel):
    active_model: str
    load_time_s: float


class HealthResponse(BaseModel):
    status: str
    active_model: str | None
    available_aliases: dict[str, str]
