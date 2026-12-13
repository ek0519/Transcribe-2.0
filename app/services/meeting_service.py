"""Service for persistent meeting recordings, audio merging, ASR, and AI summarization."""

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

_ACTIVE_PROCESSING_STATUSES = frozenset({
    MeetingStatus.merging,
    MeetingStatus.transcribing,
    MeetingStatus.summarizing,
})
_BUSY_STATUSES = _ACTIVE_PROCESSING_STATUSES | {MeetingStatus.recording}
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
    try:
        return str(uuid.UUID(meeting_id))
    except (ValueError, AttributeError, TypeError) as exc:
        raise MeetingValidationError(f"無效的會議 UUID: {meeting_id}") from exc


def _resolve_maybe_awaitable(result: Any) -> Any:
    return asyncio.run(result) if inspect.isawaitable(result) else result


def _atomic_write(target_path: Path, data: bytes | str) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = target_path.parent / f".{target_path.name}.{uuid.uuid4().hex[:8]}.tmp"
    if isinstance(data, bytes):
        tmp.write_bytes(data)
    else:
        tmp.write_text(data, encoding="utf-8")
    os.replace(tmp, target_path)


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
        self._chunk_sets: dict[str, set[int]] = {}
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
        return sorted(
            int(m.group(1))
            for p in chunks_dir.iterdir()
            if p.is_file() and (m := _CHUNK_FILE_RE.match(p.name))
        )

    def _persist_meta_unlocked(self, meeting: MeetingResponse) -> None:
        _atomic_write(
            self._meeting_dir(meeting.meeting_id) / "meta.json",
            meeting.model_dump_json(indent=2) + "\n",
        )

    def _require_unlocked(self, meeting_id: str) -> MeetingResponse:
        meeting = self._meetings.get(meeting_id)
        if meeting is None:
            raise MeetingNotFoundError(f"找不到會議: {meeting_id}")
        return meeting

    def _load_from_disk(self) -> None:
        if not self.meetings_dir.exists():
            return
        with self._lock:
            for entry in self.meetings_dir.iterdir():
                meta_path = entry / "meta.json"
                if not entry.is_dir() or not meta_path.exists():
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
                self._chunk_sets[meeting.meeting_id] = set(chunk_indices)
                if chunk_indices != meeting.received_chunks or len(chunk_indices) != meeting.chunks_received:
                    updates.update(received_chunks=chunk_indices, chunks_received=len(chunk_indices))

                tr_file = entry / "transcript.txt"
                if tr_file.exists() and not meeting.transcript:
                    updates.update(transcript=tr_file.read_text(encoding="utf-8").strip(), transcript_path=str(tr_file))

                sum_file = entry / "summary.md"
                if sum_file.exists() and not meeting.summary:
                    updates.update(summary=sum_file.read_text(encoding="utf-8"), summary_path=str(sum_file))

                if meeting.status in _ACTIVE_PROCESSING_STATUSES:
                    updates.update(
                        status=MeetingStatus.failed,
                        error="伺服器重啟中斷了處理流程，請重試",
                        updated_at=_now(),
                    )
                if updates:
                    meeting = meeting.model_copy(update=updates)
                    self._persist_meta_unlocked(meeting)
                self._meetings[meeting.meeting_id] = meeting

    def _update_meeting(self, meeting_id: str, **updates: Any) -> MeetingResponse:
        with self._lock:
            updated = self._meetings[meeting_id].model_copy(update={**updates, "updated_at": _now()})
            self._meetings[meeting_id] = updated
            self._persist_meta_unlocked(updated)
            return updated

    def list_meetings(self) -> list[MeetingResponse]:
        with self._lock:
            return sorted(self._meetings.values(), key=lambda m: m.created_at, reverse=True)

    def get_meeting(self, meeting_id: str) -> MeetingResponse | None:
        with self._lock:
            return self._meetings.get(meeting_id)

    def list_llm_models(self) -> dict[str, Any]:
        default_model = getattr(self.summary_service, "default_model", "")
        raw = _resolve_maybe_awaitable(self.summary_service.list_models())
        if isinstance(raw, dict):
            models = list(raw.get("models") or [])
            default_model = str(raw.get("default_model") or default_model)
        else:
            models = [str(m) for m in (raw or [])]
        if default_model and default_model not in models:
            models.insert(0, default_model)
        return {"default_model": default_model, "models": models}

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

        dest = meeting_dir / f"source_{sanitize_filename(Path(filename).stem)}{Path(filename).suffix or '.wav'}"
        if file_obj is not None:
            with dest.open("wb") as buf:
                shutil.copyfileobj(file_obj, buf)
        elif source_path is not None:
            shutil.copy2(source_path, dest)

        now = _now()
        meeting = MeetingResponse(
            meeting_id=meeting_id,
            status=MeetingStatus.merging,
            source_type=source_type,
            source=filename if source_type == "upload" else str(source_path or filename),
            title=(title or "").strip() or Path(filename).stem,
            meeting_time=(meeting_time or "").strip() or now.isoformat(),
            model=self.model_service.resolve_model(model),
            language=language,
            traditional_chinese=traditional_chinese,
            llm_model=(llm_model or "").strip() or self.summary_service.default_model,
            custom_instructions=custom_instructions,
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._meetings[meeting_id] = meeting
            self._persist_meta_unlocked(meeting)
            self._futures[meeting_id] = self._executor.submit(
                self._run_upload_pipeline, meeting_id, dest, model
            )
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
        nid = _validate_meeting_uuid(meeting_id)
        if chunk_index < 0:
            raise MeetingValidationError("chunk_index 不可為負數")

        with self._lock:
            existing = self._meetings.get(nid)
            if existing is not None:
                if is_final and existing.status in (_ACTIVE_PROCESSING_STATUSES | {MeetingStatus.completed}):
                    return existing
                if existing.status != MeetingStatus.recording:
                    raise MeetingConflictError(f"會議狀態為 {existing.status.value}，無法再上傳錄音片段")
            if chunk_bytes is None and not is_final:
                raise MeetingValidationError("非最終片段必須包含音訊檔案")

            now = _now()
            if existing is None:
                meeting = MeetingResponse(
                    meeting_id=nid,
                    status=MeetingStatus.recording,
                    source_type="recording",
                    source="microphone",
                    title=(title or "").strip() or None,
                    meeting_time=(meeting_time or "").strip() or now.isoformat(),
                    model=self.model_service.resolve_model((model or "").strip() or DEFAULT_MODEL),
                    language=(language or "").strip() or DEFAULT_LANGUAGE,
                    traditional_chinese=True if traditional_chinese is None else traditional_chinese,
                    llm_model=(llm_model or "").strip() or self.summary_service.default_model,
                    custom_instructions=custom_instructions,
                    created_at=now,
                    updated_at=now,
                )
            else:
                updates: dict[str, Any] = {}
                for field, val in (
                    ("title", title),
                    ("meeting_time", meeting_time),
                    ("language", language),
                    ("llm_model", llm_model),
                ):
                    if val is not None and val.strip():
                        updates[field] = val.strip()
                if model is not None and model.strip():
                    updates["model"] = self.model_service.resolve_model(model.strip())
                if traditional_chinese is not None:
                    updates["traditional_chinese"] = traditional_chinese
                if custom_instructions is not None:
                    updates["custom_instructions"] = custom_instructions
                meeting = existing.model_copy(update=updates)

            chunk_set = self._chunk_sets.setdefault(nid, set(self._scan_chunk_indices(nid)))
            if chunk_bytes:
                _atomic_write(self._chunks_dir(nid) / self._chunk_filename(chunk_index), chunk_bytes)
                chunk_set.add(chunk_index)

            chunk_indices = sorted(chunk_set)
            patch: dict[str, Any] = {
                "received_chunks": chunk_indices,
                "chunks_received": len(chunk_indices),
                "updated_at": _now(),
            }
            if is_final:
                if not chunk_indices:
                    raise MeetingValidationError("沒有收到任何錄音片段，無法合併會議音訊")
                if not meeting.title:
                    patch["title"] = f"會議錄音 {meeting.meeting_time[:16].replace('T', ' ')}"
                patch.update(status=MeetingStatus.merging, error=None)

            meeting = meeting.model_copy(update=patch)
            self._meetings[nid] = meeting
            self._persist_meta_unlocked(meeting)
            if is_final:
                self._futures[nid] = self._executor.submit(self._run_chunk_merge_pipeline, nid)
            return meeting

    def resummarize(
        self,
        meeting_id: str,
        *,
        llm_model: str | None = None,
        custom_instructions: str | None = None,
    ) -> MeetingResponse:
        with self._lock:
            meeting = self._require_unlocked(meeting_id)
            if meeting.status in _BUSY_STATUSES:
                raise MeetingConflictError(f"會議目前狀態為 {meeting.status.value}，無法重新整理摘要")

            tr_file = self._meeting_dir(meeting_id) / "transcript.txt"
            transcript_text = meeting.transcript or (tr_file.read_text(encoding="utf-8").strip() if tr_file.exists() else "")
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

            updated = self._update_meeting(meeting_id, **updates)
            self._futures[meeting_id] = self._executor.submit(self._run_resummarize_pipeline, meeting_id)
            return updated

    def get_download_path(self, meeting_id: str, fmt: str) -> tuple[Path, str]:
        with self._lock:
            meeting = self._require_unlocked(meeting_id)
            meeting_dir = self._meeting_dir(meeting_id)
            safe_title = sanitize_filename(meeting.title or meeting_id)

            if fmt == "md":
                if meeting.status in _BUSY_STATUSES:
                    raise MeetingConflictError(f"會議摘要尚未完成 (目前狀態: {meeting.status.value})")
                target = Path(meeting.summary_path) if meeting.summary_path else meeting_dir / "summary.md"
                if not target.exists():
                    raise MeetingNotFoundError("會議摘要檔案不存在")
                return target, f"{safe_title}_summary.md"

            if fmt == "txt":
                if meeting.status in {MeetingStatus.recording, MeetingStatus.merging, MeetingStatus.transcribing}:
                    raise MeetingConflictError(f"逐字稿尚未完成 (目前狀態: {meeting.status.value})")
                target = Path(meeting.transcript_path) if meeting.transcript_path else meeting_dir / "transcript.txt"
                if not target.exists():
                    raise MeetingNotFoundError("會議逐字稿檔案不存在")
                return target, f"{safe_title}_transcript.txt"

            raise MeetingValidationError(f"不支援的下載格式: {fmt}")

    def delete_meeting(self, meeting_id: str) -> None:
        with self._lock:
            meeting = self._require_unlocked(meeting_id)
            if meeting.status in _ACTIVE_PROCESSING_STATUSES:
                raise MeetingConflictError(f"會議正在處理中 ({meeting.status.value})，無法刪除")
            self._meetings.pop(meeting_id, None)
            self._chunk_sets.pop(meeting_id, None)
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
            meeting = self._require_unlocked(meeting_id)
            if meeting.status in _BUSY_STATUSES:
                raise MeetingConflictError(f"會議目前狀態為 {meeting.status.value}，無法編輯內容")

            meeting_dir = self._meeting_dir(meeting_id)
            updates: dict[str, Any] = {}
            if title is not None:
                updates["title"] = title.strip() or None
            if summary is not None:
                summary_path = meeting_dir / "summary.md"
                _atomic_write(summary_path, summary.rstrip() + "\n" if summary else "")
                updates.update(summary=summary, summary_path=str(summary_path))
            if transcript is not None:
                cleaned = transcript.strip()
                tr_path = meeting_dir / "transcript.txt"
                _atomic_write(tr_path, cleaned + "\n" if cleaned else "")
                updates.update(transcript=cleaned, transcript_path=str(tr_path))
            return self._update_meeting(meeting_id, **updates) if updates else meeting

    def wait_for_meeting(self, meeting_id: str, timeout: float | None = None) -> MeetingResponse:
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
        concat_list = output_wav_path.parent / f".concat_{uuid.uuid4().hex[:8]}.txt"
        lines = [f"file '{str(p.resolve()).replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'" for p in chunk_paths]
        concat_list.write_text("\n".join(lines) + "\n", encoding="utf-8")
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list), "-ar", "16000", "-ac", "1", str(output_wav_path)],
                capture_output=True,
                check=True,
            )
            return output_wav_path
        finally:
            concat_list.unlink(missing_ok=True)

    def _run_upload_pipeline(self, meeting_id: str, source_path: Path, model_arg: str) -> None:
        try:
            audio_wav = self._meeting_dir(meeting_id) / "audio.wav"
            if source_path.suffix.lower() == ".wav":
                os.replace(source_path, audio_wav)
            else:
                self.download_service.normalize_to_wav(source_path, audio_wav)
            self._update_meeting(meeting_id, audio_path=str(audio_wav))
            self._transcribe_and_summarize(meeting_id, audio_wav, model_arg)
        except Exception as exc:
            logger.exception("Meeting upload pipeline failed for %s", meeting_id)
            self._update_meeting(meeting_id, status=MeetingStatus.failed, error=str(exc))

    def _run_chunk_merge_pipeline(self, meeting_id: str) -> None:
        try:
            meeting = self.get_meeting(meeting_id)
            if meeting is None:
                return
            chunk_indices = self._scan_chunk_indices(meeting_id)
            if not chunk_indices:
                raise RuntimeError("找不到任何已上傳的錄音片段")
            chunk_paths = [self._chunks_dir(meeting_id) / self._chunk_filename(i) for i in chunk_indices]
            audio_wav = self._meeting_dir(meeting_id) / "audio.wav"
            self._merge_wav_chunks(chunk_paths, audio_wav)
            self._update_meeting(meeting_id, audio_path=str(audio_wav))
            self._transcribe_and_summarize(meeting_id, audio_wav, meeting.model)
        except Exception as exc:
            logger.exception("Meeting chunk merge pipeline failed for %s", meeting_id)
            self._update_meeting(meeting_id, status=MeetingStatus.failed, error=str(exc))

    def _transcribe_and_summarize(self, meeting_id: str, audio_wav: Path, model_arg: str) -> None:
        meeting = self.get_meeting(meeting_id)
        if meeting is None:
            return
        self._update_meeting(meeting_id, status=MeetingStatus.transcribing)
        payload = self.model_service.transcribe(
            audio_path=audio_wav, model_arg=model_arg, language=meeting.language,
            punctuation=True, vad=True, max_tokens=512,
        )
        transcript_text = self.transcript_service.convert_text(
            str(payload.get("text") or "").strip(),
            language=meeting.language,
            traditional_chinese=meeting.traditional_chinese,
        ).strip()
        tr_path = self._meeting_dir(meeting_id) / "transcript.txt"
        _atomic_write(tr_path, transcript_text + "\n")

        self._update_meeting(
            meeting_id,
            status=MeetingStatus.summarizing,
            load_time_s=payload.get("load_time_s"),
            infer_time_s=payload.get("infer_time_s"),
            generation_tps=payload.get("generation_tps"),
            transcript=transcript_text,
            transcript_path=str(tr_path),
        )
        self._run_summarize_step(meeting_id, transcript_text)

    def _run_resummarize_pipeline(self, meeting_id: str) -> None:
        try:
            meeting = self.get_meeting(meeting_id)
            if meeting is None:
                return
            tr_file = self._meeting_dir(meeting_id) / "transcript.txt"
            text = meeting.transcript or (tr_file.read_text(encoding="utf-8").strip() if tr_file.exists() else "")
            if not text:
                raise RuntimeError("逐字稿內容為空，無法產生摘要")
            self._run_summarize_step(meeting_id, text)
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
        used_llm = meeting.llm_model
        if isinstance(result, dict):
            summary_md = str(
                result.get("summary_md") or result.get("summary") or result.get("markdown") or result.get("text") or ""
            )
            elapsed = float(result.get("summarize_time_s") or elapsed)
            if result.get("llm_model") or result.get("model"):
                used_llm = str(result.get("llm_model") or result.get("model"))
        else:
            summary_md = str(result or "")

        summary_path = self._meeting_dir(meeting_id) / "summary.md"
        _atomic_write(summary_path, summary_md.rstrip() + "\n")
        self._update_meeting(
            meeting_id,
            status=MeetingStatus.completed,
            llm_model=used_llm,
            summarize_time_s=elapsed,
            summary=summary_md,
            summary_path=str(summary_path),
            error=None,
        )

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False)
