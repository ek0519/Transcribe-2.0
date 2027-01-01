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
    translate_model: str | None = Field(
        None,
        description="Optional translation model alias ('0.8b', '2b', '8b') or HF repo ID",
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
    proofread_time_s: float | None = None
    generation_tps: float | None = None
    text: str | None = None
    translated_text: str | None = None
    segments: list[dict[str, Any]] | None = None
    txt_path: str | None = None
    json_path: str | None = None
    srt_path: str | None = None
    cleaned_srt_path: str | None = None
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
    active_translate_model: str | None = None
    available_translate_aliases: dict[str, str] = Field(default_factory=dict)


class TranscriptProofreadRequest(BaseModel):
    text: str = Field(..., min_length=1, description="Raw transcript text to proofread into structured Markdown")
    title: str | None = Field(None, description="Optional title/context to help fix proper nouns")
    language: str = Field("zh", description="Source transcript language code (e.g. zh, en, ja, ko)")
    target_lang: str | None = Field(None, description="Optional target output language (e.g. zh-TW, en, ja)")
    llm_model: str | None = Field(None, description="Optional OpenAI-compatible LLM model override")
    custom_instructions: str | None = Field(None, description="Optional extra proofreading instructions")


class TranscriptProofreadResponse(BaseModel):
    text: str
    llm_model: str
    proofread_time_s: float
    chunks_count: int


class MeetingStatus(str, Enum):
    recording = "recording"
    merging = "merging"
    transcribing = "transcribing"
    summarizing = "summarizing"
    completed = "completed"
    failed = "failed"


class MeetingResponse(BaseModel):
    meeting_id: str
    status: MeetingStatus
    source_type: str
    source: str | None = None
    title: str | None = None
    meeting_time: str
    model: str
    language: str
    traditional_chinese: bool = True
    llm_model: str | None = None
    custom_instructions: str | None = None
    created_at: datetime
    updated_at: datetime
    chunks_received: int = 0
    received_chunks: list[int] = Field(default_factory=list)
    load_time_s: float | None = None
    infer_time_s: float | None = None
    summarize_time_s: float | None = None
    generation_tps: float | None = None
    transcript: str | None = None
    summary: str | None = None
    audio_path: str | None = None
    transcript_path: str | None = None
    summary_path: str | None = None
    error: str | None = None


class MeetingSummarizeRequest(BaseModel):
    llm_model: str | None = Field(
        None,
        description="Optional LLM model ID override",
    )
    custom_instructions: str | None = Field(
        None,
        description="Optional custom instructions for summarization",
    )


class MeetingUpdateRequest(BaseModel):
    title: str | None = Field(None, description="Updated meeting title")
    summary: str | None = Field(None, description="Updated Markdown summary")
    transcript: str | None = Field(None, description="Updated raw transcript text")


class LLMModelsResponse(BaseModel):
    default_model: str
    models: list[str]
