"""Service for managing persistent meeting recordings, audio merging, ASR, and AI summarization."""

from __future__ import annotations

import asyncio
from concurrent.futures import Future, ThreadPoolExecutor
from datetime import datetime, timezone
import inspect
import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import time
from typing import TYPE_CHECKING, Any, BinaryIO
import uuid

from app.config import DEFAULT_LANGUAGE, DEFAULT_MODEL, MEETINGS_DIR
from app.schemas import MeetingResponse, MeetingStatus
from app.services.download_service import DownloadService, sanitize_filename
from app.services.model_service import ModelService
from app.services.transcript_service import TranscriptService

if TYPE_CHECKING:
    from app.services.meeting_summary_service import MeetingSummaryService

logger = logging.getLogger(__name__)

_ACTIVE_PROCESSING_STATUSES = {
    MeetingStatus.merging,
    MeetingStatus.transcribing,
    MeetingStatus.summarizing,
}
_CHUNK_FILE_RE = re.compile(r"^chunk_(\d+)\.wav$")


class MeetingNotFoundError(Exception):
    """Raised when a requested meeting does not exist."""


class MeetingConflictError(Exception):
    """Raised when an operation conflicts with the meeting's current state."""


class MeetingValidationError(Exception):
    """Raised when meeting input parameters are invalid."""


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _validate_meeting_uuid(meeting_id: str) -> str:
    """Validate and normalize a meeting UUID string to prevent path traversal."""
    try:
        return str(uuid.UUID(meeting_id))
    except (ValueError, AttributeError, TypeError) as exc:
        raise MeetingValidationError(f"無效的會議 UUID: {meeting_id}") from exc


def _resolve_maybe_awaitable(result: Any) -> Any:
    """Run an awaitable synchronously when called from a worker thread."""
    if inspect.isawaitable(result):
        return asyncio.run(result)
    return result


class MeetingService:
    """Coordinates meeting workspaces, chunked recording recovery, ASR, and LLM summarization."""

    def __init__(
        self,
        download_service: DownloadService,
        model_service: ModelService,
        transcript_service: TranscriptService,
        summary_service: MeetingSummaryService,
        meetings_dir: Path = MEETINGS_DIR,
    ) -> None:
        self.download_service = download_service
        self.model_service = model_service
        self.transcript_service = transcript_service
        self.summary_service = summary_service
        self.meetings_dir = Path(meetings_dir)
        self.meetings_dir.mkdir(parents=True, exist_ok=True)
        self._meetings: dict[str, MeetingResponse] = {}
        self._futures: dict[str, Future[Any]] = {}
        self._lock = threading.RLock()
        self._executor = ThreadPoolExecutor(max_workers=2)
        self._load_from_disk()

    def _meeting_dir(self, meeting_id: str) -> Path:
        return self.meetings_dir / meeting_id

    def _chunks_dir(self, meeting_id: str) -> Path:
        return self._meeting_dir(meeting_id) / "chunks"

    @staticmethod
    def _chunk_filename(chunk_index: int) -> str:
        return f"chunk_{chunk_index:06d}.wav"

    def _scan_chunk_indices(self, meeting_id: str) -> list[int]:
        chunks_dir = self._chunks_dir(meeting_id)
        if not chunks_dir.exists():
            return []
        indices: list[int] = []
        for path in chunks_dir.iterdir():
            if not path.is_file():
                continue
            match = _CHUNK_FILE_RE.match(path.name)
            if match:
                indices.append(int(match.group(1)))
        indices.sort()
        return indices

    def _persist_meta_unlocked(self, meeting: MeetingResponse) -> None:
        meeting_dir = self._meeting_dir(meeting.meeting_id)
        meeting_dir.mkdir(parents=True, exist_ok=True)
        meta_path = meeting_dir / "meta.json"
        tmp_path = meeting_dir / f".meta.{uuid.uuid4().hex[:8]}.tmp"
        tmp_path.write_text(
            meeting.model_dump_json(indent=2) + "\n",
            encoding="utf-8",
        )
        os.replace(tmp_path, meta_path)

    @staticmethod
    def _atomic_write_bytes(target_path: Path, data: bytes) -> None:
        target_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = target_path.parent / f".{target_path.name}.{uuid.uuid4().hex[:8]}.tmp"
        tmp_path.write_bytes(data)
        os.replace(tmp_path, target_path)

    @staticmethod
    def _atomic_write_text(target_path: Path, text: str) -> None:
        target_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = target_path.parent / f".{target_path.name}.{uuid.uuid4().hex[:8]}.tmp"
        tmp_path.write_text(text, encoding="utf-8")
        os.replace(tmp_path, target_path)

    def _load_from_disk(self) -> None:
        """Scan persisted meeting directories on startup so restarts preserve history & recordings."""
        if not self.meetings_dir.exists():
            return
        with self._lock:
            for entry in self.meetings_dir.iterdir():
                if not entry.is_dir():
                    continue
                meta_path = entry / "meta.json"
                if not meta_path.exists():
                    continue
                try:
                    meeting = MeetingResponse.model_validate_json(
                        meta_path.read_text(encoding="utf-8")
                    )
                except Exception as exc:
                    logger.warning("Failed to load meeting metadata %s: %s", meta_path, exc)
                    continue

                updates: dict[str, Any] = {}
                chunk_indices = self._scan_chunk_indices(meeting.meeting_id)
                if chunk_indices != meeting.received_chunks or len(chunk_indices) != meeting.chunks_received:
                    updates["received_chunks"] = chunk_indices
                    updates["chunks_received"] = len(chunk_indices)

                transcript_file = entry / "transcript.txt"
                if transcript_file.exists() and not meeting.transcript:
                    updates["transcript"] = transcript_file.read_text(encoding="utf-8").strip()
                    updates["transcript_path"] = str(transcript_file)

                summary_file = entry / "summary.md"
                if summary_file.exists() and not meeting.summary:
                    updates["summary"] = summary_file.read_text(encoding="utf-8")
                    updates["summary_path"] = str(summary_file)

                if meeting.status in _ACTIVE_PROCESSING_STATUSES:
                    updates["status"] = MeetingStatus.failed
                    updates["error"] = "伺服器重啟中斷了處理流程，請重試"
                    updates["updated_at"] = _now()

                if updates:
                    meeting = meeting.model_copy(update=updates)
                    self._persist_meta_unlocked(meeting)

                self._meetings[meeting.meeting_id] = meeting

    def _update_meeting(self, meeting_id: str, **updates: Any) -> MeetingResponse:
        with self._lock:
            meeting = self._meetings[meeting_id]
            updated = meeting.model_copy(update={**updates, "updated_at": _now()})
            self._meetings[meeting_id] = updated
            self._persist_meta_unlocked(updated)
            return updated

    def list_meetings(self) -> list[MeetingResponse]:
        with self._lock:
            return sorted(
                self._meetings.values(),
                key=lambda m: m.created_at,
                reverse=True,
            )

    def get_meeting(self, meeting_id: str) -> MeetingResponse | None:
        with self._lock:
            return self._meetings.get(meeting_id)

    def list_llm_models(self) -> dict[str, Any]:
        default_model = getattr(self.summary_service, "default_model", "")
        raw_models = _resolve_maybe_awaitable(self.summary_service.list_models())
        if isinstance(raw_models, dict):
            models = list(raw_models.get("models") or [])
            default_model = str(raw_models.get("default_model") or default_model)
        else:
            models = [str(m) for m in (raw_models or [])]
        if default_model and default_model not in models:
            models.insert(0, default_model)
        return {
            "default_model": default_model,
            "models": models,
        }

    def submit_upload(
        self,
        *,
        file_obj: BinaryIO | None = None,
        source_path: Path | None = None,
        filename: str = "upload.wav",
        title: str | None = None,
        meeting_time: str | None = None,
        model: str = "2b",
        language: str = "zh",
        traditional_chinese: bool = True,
        llm_model: str | None = None,
        custom_instructions: str | None = None,
        source_type: str = "upload",
    ) -> MeetingResponse:
        if file_obj is None and source_path is None:
            raise MeetingValidationError("必須提供音訊檔案")

        meeting_id = str(uuid.uuid4())
        meeting_dir = self._meeting_dir(meeting_id)
        meeting_dir.mkdir(parents=True, exist_ok=True)

        suffix = Path(filename).suffix or ".wav"
        safe_stem = sanitize_filename(Path(filename).stem)
        dest_source_path = meeting_dir / f"source_{safe_stem}{suffix}"

        if file_obj is not None:
            with dest_source_path.open("wb") as buf:
                shutil.copyfileobj(file_obj, buf)
        elif source_path is not None:
            shutil.copy2(source_path, dest_source_path)

        now = _now()
        resolved_meeting_time = (meeting_time or "").strip() or now.isoformat()
        resolved_title = (title or "").strip() or Path(filename).stem
        resolved_llm_model = (llm_model or "").strip() or self.summary_service.default_model

        meeting = MeetingResponse(
            meeting_id=meeting_id,
            status=MeetingStatus.merging,
            source_type=source_type,
            source=filename if source_type == "upload" else str(source_path or filename),
            title=resolved_title,
            meeting_time=resolved_meeting_time,
            model=self.model_service.resolve_model(model),
            language=language,
            traditional_chinese=traditional_chinese,
            llm_model=resolved_llm_model,
            custom_instructions=custom_instructions,
            created_at=now,
            updated_at=now,
        )

        with self._lock:
            self._meetings[meeting_id] = meeting
            self._persist_meta_unlocked(meeting)
            future = self._executor.submit(
                self._run_upload_pipeline,
                meeting_id,
                dest_source_path,
                model,
            )
            self._futures[meeting_id] = future

        return meeting

    def upload_chunk(
        self,
        *,
        meeting_id: str,
        chunk_index: int,
        is_final: bool = False,
        chunk_bytes: bytes | None = None,
        title: str | None = None,
        meeting_time: str | None = None,
        model: str | None = None,
        language: str | None = None,
        traditional_chinese: bool | None = None,
        llm_model: str | None = None,
        custom_instructions: str | None = None,
    ) -> MeetingResponse:
        normalized_id = _validate_meeting_uuid(meeting_id)
        if chunk_index < 0:
            raise MeetingValidationError("chunk_index 不可為負數")

        with self._lock:
            existing = self._meetings.get(normalized_id)
            if existing is not None:
                # Idempotent guard when a retried is_final=true response was lost.
                if is_final and existing.status in (
                    _ACTIVE_PROCESSING_STATUSES | {MeetingStatus.completed}
                ):
                    return existing
                if existing.status != MeetingStatus.recording:
                    raise MeetingConflictError(
                        f"會議狀態為 {existing.status.value}，無法再上傳錄音片段"
                    )

            if chunk_bytes is None and not is_final:
                raise MeetingValidationError("非最終片段必須包含音訊檔案")

            now = _now()
            if existing is None:
                resolved_meeting_time = (meeting_time or "").strip() or now.isoformat()
                resolved_title = (title or "").strip() or None
                resolved_model = self.model_service.resolve_model(
                    (model or "").strip() or DEFAULT_MODEL
                )
                resolved_language = (language or "").strip() or DEFAULT_LANGUAGE
                resolved_tc = True if traditional_chinese is None else traditional_chinese
                resolved_llm_model = (llm_model or "").strip() or self.summary_service.default_model
                meeting = MeetingResponse(
                    meeting_id=normalized_id,
                    status=MeetingStatus.recording,
                    source_type="recording",
                    source="microphone",
                    title=resolved_title,
                    meeting_time=resolved_meeting_time,
                    model=resolved_model,
                    language=resolved_language,
                    traditional_chinese=resolved_tc,
                    llm_model=resolved_llm_model,
                    custom_instructions=custom_instructions,
                    created_at=now,
                    updated_at=now,
                )
            else:
                updates: dict[str, Any] = {}
                if title is not None and title.strip():
                    updates["title"] = title.strip()
                if meeting_time is not None and meeting_time.strip():
                    updates["meeting_time"] = meeting_time.strip()
                if model is not None and model.strip():
                    updates["model"] = self.model_service.resolve_model(model.strip())
                if language is not None and language.strip():
                    updates["language"] = language.strip()
                if traditional_chinese is not None:
                    updates["traditional_chinese"] = traditional_chinese
                if llm_model is not None and llm_model.strip():
                    updates["llm_model"] = llm_model.strip()
                if custom_instructions is not None:
                    updates["custom_instructions"] = custom_instructions
                meeting = existing.model_copy(update=updates)

            if chunk_bytes is not None and len(chunk_bytes) > 0:
                chunk_path = self._chunks_dir(normalized_id) / self._chunk_filename(chunk_index)
                self._atomic_write_bytes(chunk_path, chunk_bytes)

            chunk_indices = self._scan_chunk_indices(normalized_id)
            meeting = meeting.model_copy(
                update={
                    "received_chunks": chunk_indices,
                    "chunks_received": len(chunk_indices),
                    "updated_at": _now(),
                }
            )

            if is_final:
                if not chunk_indices:
                    raise MeetingValidationError("沒有收到任何錄音片段，無法合併會議音訊")
                if not meeting.title:
                    meeting = meeting.model_copy(
                        update={
                            "title": f"會議錄音 {meeting.meeting_time[:16].replace('T', ' ')}",
                        }
                    )
                meeting = meeting.model_copy(
                    update={"status": MeetingStatus.merging, "error": None}
                )

            self._meetings[normalized_id] = meeting
            self._persist_meta_unlocked(meeting)

            if is_final:
                future = self._executor.submit(
                    self._run_chunk_merge_pipeline,
                    normalized_id,
                )
                self._futures[normalized_id] = future

            return meeting

    def resummarize(
        self,
        meeting_id: str,
        *,
        llm_model: str | None = None,
        custom_instructions: str | None = None,
    ) -> MeetingResponse:
        with self._lock:
            meeting = self._meetings.get(meeting_id)
            if meeting is None:
                raise MeetingNotFoundError(f"找不到會議: {meeting_id}")
            if meeting.status in (_ACTIVE_PROCESSING_STATUSES | {MeetingStatus.recording}):
                raise MeetingConflictError(
                    f"會議目前狀態為 {meeting.status.value}，無法重新整理摘要"
                )

            transcript_file = self._meeting_dir(meeting_id) / "transcript.txt"
            transcript_text = meeting.transcript
            if not transcript_text and transcript_file.exists():
                transcript_text = transcript_file.read_text(encoding="utf-8").strip()
            if not transcript_text:
                raise MeetingConflictError("找不到已儲存的逐字稿，無法重新整理摘要")

            updates: dict[str, Any] = {
                "status": MeetingStatus.summarizing,
                "error": None,
                "transcript": transcript_text,
            }
            if llm_model is not None and llm_model.strip():
                updates["llm_model"] = llm_model.strip()
            if custom_instructions is not None:
                updates["custom_instructions"] = custom_instructions

            updated = meeting.model_copy(update={**updates, "updated_at": _now()})
            self._meetings[meeting_id] = updated
            self._persist_meta_unlocked(updated)

            future = self._executor.submit(self._run_resummarize_pipeline, meeting_id)
            self._futures[meeting_id] = future
            return updated

    def get_download_path(self, meeting_id: str, fmt: str) -> tuple[Path, str]:
        with self._lock:
            meeting = self._meetings.get(meeting_id)
            if meeting is None:
                raise MeetingNotFoundError(f"找不到會議: {meeting_id}")

            meeting_dir = self._meeting_dir(meeting_id)
            safe_title = sanitize_filename(meeting.title or meeting_id)

            if fmt == "md":
                target = Path(meeting.summary_path) if meeting.summary_path else meeting_dir / "summary.md"
                if meeting.status in (_ACTIVE_PROCESSING_STATUSES | {MeetingStatus.recording}):
                    raise MeetingConflictError(
                        f"會議摘要尚未完成 (目前狀態: {meeting.status.value})"
                    )
                if not target.exists():
                    raise MeetingNotFoundError("會議摘要檔案不存在")
                return target, f"{safe_title}_summary.md"

            if fmt == "txt":
                target = Path(meeting.transcript_path) if meeting.transcript_path else meeting_dir / "transcript.txt"
                if meeting.status in {
                    MeetingStatus.recording,
                    MeetingStatus.merging,
                    MeetingStatus.transcribing,
                }:
                    raise MeetingConflictError(
                        f"逐字稿尚未完成 (目前狀態: {meeting.status.value})"
                    )
                if not target.exists():
                    raise MeetingNotFoundError("會議逐字稿檔案不存在")
                return target, f"{safe_title}_transcript.txt"

            raise MeetingValidationError(f"不支援的下載格式: {fmt}")

    def delete_meeting(self, meeting_id: str) -> None:
        with self._lock:
            meeting = self._meetings.get(meeting_id)
            if meeting is None:
                raise MeetingNotFoundError(f"找不到會議: {meeting_id}")
            if meeting.status in _ACTIVE_PROCESSING_STATUSES:
                raise MeetingConflictError(
                    f"會議正在處理中 ({meeting.status.value})，無法刪除"
                )
            self._meetings.pop(meeting_id, None)
            self._futures.pop(meeting_id, None)
            meeting_dir = self._meeting_dir(meeting_id)
            if meeting_dir.exists():
                shutil.rmtree(meeting_dir)

    def update_meeting(
        self,
        meeting_id: str,
        *,
        title: str | None = None,
        summary: str | None = None,
        transcript: str | None = None,
    ) -> MeetingResponse:
        with self._lock:
            meeting = self._meetings.get(meeting_id)
            if meeting is None:
                raise MeetingNotFoundError(f"找不到會議: {meeting_id}")
            if meeting.status in (_ACTIVE_PROCESSING_STATUSES | {MeetingStatus.recording}):
                raise MeetingConflictError(
                    f"會議目前狀態為 {meeting.status.value}，無法編輯內容"
                )

            meeting_dir = self._meeting_dir(meeting_id)
            updates: dict[str, Any] = {}

            if title is not None:
                cleaned_title = title.strip()
                updates["title"] = cleaned_title if cleaned_title else None

            if summary is not None:
                summary_path = meeting_dir / "summary.md"
                self._atomic_write_text(
                    summary_path,
                    summary.rstrip() + "\n" if summary else "",
                )
                updates["summary"] = summary
                updates["summary_path"] = str(summary_path)

            if transcript is not None:
                transcript_text = transcript.strip()
                transcript_path = meeting_dir / "transcript.txt"
                self._atomic_write_text(
                    transcript_path,
                    transcript_text + "\n" if transcript_text else "",
                )
                updates["transcript"] = transcript_text
                updates["transcript_path"] = str(transcript_path)

            if not updates:
                return meeting

            updated = meeting.model_copy(update={**updates, "updated_at": _now()})
            self._meetings[meeting_id] = updated
            self._persist_meta_unlocked(updated)
            return updated

    def wait_for_meeting(self, meeting_id: str, timeout: float | None = None) -> MeetingResponse:
        """Block until the active background task for meeting_id finishes, then return latest state."""
        with self._lock:
            future = self._futures.get(meeting_id)
        if future is not None:
            future.result(timeout=timeout)
        meeting = self.get_meeting(meeting_id)
        if meeting is None:
            raise MeetingNotFoundError(f"找不到會議: {meeting_id}")
        return meeting

    def _merge_wav_chunks(self, chunk_paths: list[Path], output_wav_path: Path) -> Path:
        if hasattr(self.download_service, "merge_wav_chunks"):
            return self.download_service.merge_wav_chunks(chunk_paths, output_wav_path)

        output_wav_path.parent.mkdir(parents=True, exist_ok=True)
        concat_list_path = output_wav_path.parent / f".concat_{uuid.uuid4().hex[:8]}.txt"
        lines = []
        for path in chunk_paths:
            escaped = str(path.resolve()).replace("'", "'\\''")
            lines.append(f"file '{escaped}'")
        concat_list_path.write_text("\n".join(lines) + "\n", encoding="utf-8")

        try:
            cmd = [
                "ffmpeg",
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                str(concat_list_path),
                "-ar",
                "16000",
                "-ac",
                "1",
                str(output_wav_path),
            ]
            subprocess.run(cmd, capture_output=True, check=True)
            return output_wav_path
        finally:
            concat_list_path.unlink(missing_ok=True)

    def _run_upload_pipeline(
        self,
        meeting_id: str,
        source_path: Path,
        model_arg: str,
    ) -> None:
        try:
            meeting_dir = self._meeting_dir(meeting_id)
            audio_wav_path = meeting_dir / "audio.wav"
            if source_path.suffix.lower() == ".wav":
                # mlx-audio decodes and resamples WAV natively (miniaudio), no ffmpeg pass needed.
                os.replace(source_path, audio_wav_path)
            else:
                self.download_service.normalize_to_wav(source_path, audio_wav_path)
            self._update_meeting(meeting_id, audio_path=str(audio_wav_path))
            self._transcribe_and_summarize(meeting_id, audio_wav_path, model_arg)
        except Exception as exc:
            logger.exception("Meeting upload pipeline failed for %s", meeting_id)
            self._update_meeting(meeting_id, status=MeetingStatus.failed, error=str(exc))

    def _run_chunk_merge_pipeline(self, meeting_id: str) -> None:
        try:
            meeting = self.get_meeting(meeting_id)
            if meeting is None:
                return
            meeting_dir = self._meeting_dir(meeting_id)
            chunk_indices = self._scan_chunk_indices(meeting_id)
            if not chunk_indices:
                raise RuntimeError("找不到任何已上傳的錄音片段")
            chunk_paths = [
                self._chunks_dir(meeting_id) / self._chunk_filename(idx)
                for idx in chunk_indices
            ]
            audio_wav_path = meeting_dir / "audio.wav"
            self._merge_wav_chunks(chunk_paths, audio_wav_path)
            self._update_meeting(meeting_id, audio_path=str(audio_wav_path))
            self._transcribe_and_summarize(meeting_id, audio_wav_path, meeting.model)
        except Exception as exc:
            logger.exception("Meeting chunk merge pipeline failed for %s", meeting_id)
            self._update_meeting(meeting_id, status=MeetingStatus.failed, error=str(exc))

    def _transcribe_and_summarize(
        self,
        meeting_id: str,
        audio_wav_path: Path,
        model_arg: str,
    ) -> None:
        meeting = self.get_meeting(meeting_id)
        if meeting is None:
            return

        self._update_meeting(meeting_id, status=MeetingStatus.transcribing)
        payload = self.model_service.transcribe(
            audio_path=audio_wav_path,
            model_arg=model_arg,
            language=meeting.language,
            punctuation=True,
            vad=True,
            max_tokens=512,
        )
        raw_text = str(payload.get("text") or "").strip()
        transcript_text = self.transcript_service.convert_text(
            raw_text,
            language=meeting.language,
            traditional_chinese=meeting.traditional_chinese,
        ).strip()

        transcript_path = self._meeting_dir(meeting_id) / "transcript.txt"
        self._atomic_write_text(transcript_path, transcript_text + "\n")

        self._update_meeting(
            meeting_id,
            status=MeetingStatus.summarizing,
            load_time_s=payload.get("load_time_s"),
            infer_time_s=payload.get("infer_time_s"),
            generation_tps=payload.get("generation_tps"),
            transcript=transcript_text,
            transcript_path=str(transcript_path),
        )
        self._run_summarize_step(meeting_id, transcript_text)

    def _run_resummarize_pipeline(self, meeting_id: str) -> None:
        try:
            meeting = self.get_meeting(meeting_id)
            if meeting is None:
                return
            transcript_file = self._meeting_dir(meeting_id) / "transcript.txt"
            transcript_text = meeting.transcript or ""
            if not transcript_text and transcript_file.exists():
                transcript_text = transcript_file.read_text(encoding="utf-8").strip()
            if not transcript_text:
                raise RuntimeError("逐字稿內容為空，無法產生摘要")
            self._run_summarize_step(meeting_id, transcript_text)
        except Exception as exc:
            logger.exception("Meeting resummarize pipeline failed for %s", meeting_id)
            self._update_meeting(meeting_id, status=MeetingStatus.failed, error=str(exc))

    def _run_summarize_step(self, meeting_id: str, transcript_text: str) -> None:
        meeting = self.get_meeting(meeting_id)
        if meeting is None:
            return

        t0 = time.perf_counter()
        result = _resolve_maybe_awaitable(
            self.summary_service.summarize(
                transcript_text,
                title=meeting.title or f"Meeting {meeting.meeting_id[:8]}",
                meeting_time=meeting.meeting_time,
                meeting_id=meeting.meeting_id,
                asr_model=meeting.model,
                language=meeting.language,
                llm_model=meeting.llm_model,
                custom_instructions=meeting.custom_instructions,
            )
        )
        elapsed = round(time.perf_counter() - t0, 3)

        used_llm_model = meeting.llm_model
        if isinstance(result, dict):
            summary_md = str(
                result.get("summary_md")
                or result.get("summary")
                or result.get("markdown")
                or result.get("text")
                or ""
            )
            elapsed = float(result.get("summarize_time_s") or elapsed)
            if result.get("llm_model") or result.get("model"):
                used_llm_model = str(result.get("llm_model") or result.get("model"))
        else:
            summary_md = str(result or "")

        summary_path = self._meeting_dir(meeting_id) / "summary.md"
        self._atomic_write_text(summary_path, summary_md.rstrip() + "\n")

        self._update_meeting(
            meeting_id,
            status=MeetingStatus.completed,
            llm_model=used_llm_model,
            summarize_time_s=elapsed,
            summary=summary_md,
            summary_path=str(summary_path),
            error=None,
        )

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False)
