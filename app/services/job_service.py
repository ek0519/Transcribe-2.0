"""Service for managing background transcription jobs."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import logging
from pathlib import Path
import threading
import uuid

from app.schemas import JobResponse, JobStatus, YouTubeJobRequest
from app.services.download_service import DownloadService
from app.services.model_service import ModelService
from app.services.srt_proofread_service import SrtProofreadService
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService

logger = logging.getLogger(__name__)


def _now() -> datetime:
    return datetime.now(timezone.utc)


class JobService:
    """Coordinates async download, MLX inference, and transcript persistence."""

    def __init__(
        self,
        download_service: DownloadService,
        model_service: ModelService,
        transcript_service: TranscriptService,
        translation_service: TranslationService | None = None,
        srt_proofread_service: SrtProofreadService | None = None,
    ) -> None:
        self.download_service = download_service
        self.model_service = model_service
        self.transcript_service = transcript_service
        self.translation_service = translation_service
        self.srt_proofread_service = srt_proofread_service
        self._jobs: dict[str, JobResponse] = {}
        self._lock = threading.Lock()
        self._executor = ThreadPoolExecutor(max_workers=2)

    def list_jobs(self) -> list[JobResponse]:
        with self._lock:
            return sorted(self._jobs.values(), key=lambda j: j.created_at, reverse=True)

    def get_job(self, job_id: str) -> JobResponse | None:
        with self._lock:
            return self._jobs.get(job_id)

    def _update_job(self, job_id: str, **updates: object) -> None:
        with self._lock:
            self._jobs[job_id] = self._jobs[job_id].model_copy(
                update={**updates, "updated_at": _now()}
            )

    def _register_job(
        self,
        *,
        source_type: str,
        source: str,
        model: str,
        language: str,
        traditional_chinese: bool,
        translate_to: str | None = None,
        title: str | None = None,
    ) -> JobResponse:
        now = _now()
        job = JobResponse(
            job_id=uuid.uuid4().hex[:12],
            status=JobStatus.queued,
            source_type=source_type,
            source=source,
            title=title,
            model=self.model_service.resolve_model(model),
            language=language,
            traditional_chinese=traditional_chinese,
            translate_to=translate_to,
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._jobs[job.job_id] = job
        return job

    def submit_youtube_job(self, req: YouTubeJobRequest) -> JobResponse:
        job = self._register_job(
            source_type="youtube",
            source=req.url,
            model=req.model,
            language=req.language,
            traditional_chinese=req.traditional_chinese,
            translate_to=req.translate_to,
        )
        self._executor.submit(
            self._execute_job,
            job_id=job.job_id,
            url=req.url,
            model=req.model,
            language=req.language,
            punctuation=req.punctuation,
            vad=req.vad,
            max_tokens=req.max_tokens,
            traditional_chinese=req.traditional_chinese,
            translate_to=req.translate_to,
            translate_model=req.translate_model,
        )
        return job

    def submit_upload_srt_job(
        self,
        raw_path: Path,
        filename: str,
        model: str = "2b",
        language: str = "zh",
        traditional_chinese: bool = True,
        vad_merge_gap_s: float = 0.35,
        vad_max_chunk_s: float = 8.0,
        max_chars: int = 42,
        proofread: bool = True,
        llm_model: str | None = None,
    ) -> JobResponse:
        job = self._register_job(
            source_type="upload_srt",
            source=filename,
            title=Path(filename).stem,
            model=model,
            language=language,
            traditional_chinese=traditional_chinese,
        )
        self._executor.submit(
            self._execute_job,
            job_id=job.job_id,
            raw_path=raw_path,
            filename=filename,
            model=model,
            language=language,
            traditional_chinese=traditional_chinese,
            vad_merge_gap_s=vad_merge_gap_s,
            vad_max_chunk_s=vad_max_chunk_s,
            max_chars=max_chars,
            save_srt=True,
            proofread=proofread,
            llm_model=llm_model,
        )
        return job

    def submit_upload_job(
        self,
        raw_path: Path,
        filename: str,
        model: str,
        language: str,
        punctuation: bool,
        vad: bool,
        max_tokens: int,
        traditional_chinese: bool,
        translate_to: str | None = None,
        translate_model: str | None = None,
    ) -> JobResponse:
        job = self._register_job(
            source_type="upload",
            source=filename,
            title=Path(filename).stem,
            model=model,
            language=language,
            traditional_chinese=traditional_chinese,
            translate_to=translate_to,
        )
        self._executor.submit(
            self._execute_job,
            job_id=job.job_id,
            raw_path=raw_path,
            filename=filename,
            model=model,
            language=language,
            punctuation=punctuation,
            vad=vad,
            max_tokens=max_tokens,
            traditional_chinese=traditional_chinese,
            translate_to=translate_to,
            translate_model=translate_model,
        )
        return job

    def _execute_job(
        self,
        *,
        job_id: str,
        model: str,
        language: str,
        traditional_chinese: bool,
        url: str | None = None,
        raw_path: Path | None = None,
        filename: str | None = None,
        punctuation: bool = True,
        vad: bool = True,
        max_tokens: int = 512,
        translate_to: str | None = None,
        translate_model: str | None = None,
        vad_merge_gap_s: float | None = None,
        vad_max_chunk_s: float | None = None,
        max_chars: int = 42,
        save_srt: bool = False,
        proofread: bool = True,
        llm_model: str | None = None,
    ) -> None:
        try:
            self._update_job(job_id, status=JobStatus.downloading)
            if url is not None:
                wav_path, title = self.download_service.download_youtube_audio(url)
                source, stem = url, wav_path.stem
                self._update_job(job_id, status=JobStatus.transcribing, title=title)
            else:
                assert raw_path is not None and filename is not None
                wav_path = (
                    raw_path
                    if raw_path.suffix.lower() == ".wav"
                    else self.download_service.normalize_to_wav(raw_path, raw_path.with_suffix(".wav"))
                )
                title = Path(filename).stem
                source, stem = filename, f"{job_id}_{title}"
                self._update_job(job_id, status=JobStatus.transcribing)

            payload = self.model_service.transcribe(
                audio_path=wav_path,
                model_arg=model,
                language=language,
                punctuation=punctuation,
                vad=vad,
                max_tokens=max_tokens,
                vad_merge_gap_s=vad_merge_gap_s,
                vad_max_chunk_s=vad_max_chunk_s,
            )
            payload.update({"title": title, "source": source, "audio": str(wav_path)})

            if translate_to and self.translation_service is not None:
                tr = self.translation_service.translate(
                    payload["text"],
                    target_lang=translate_to,
                    source_lang=language,
                    model=translate_model,
                )
                payload["translate_to"] = translate_to
                payload["translated_text"] = tr["text"]
                payload["translate_time_s"] = tr["translate_time_s"]

            txt_path, json_path, payload = self.transcript_service.postprocess_and_save(
                stem=stem,
                payload=payload,
                language=language,
                traditional_chinese=traditional_chinese,
            )
            updates: dict[str, object] = {
                "status": JobStatus.completed,
                "load_time_s": payload["load_time_s"],
                "infer_time_s": payload["infer_time_s"],
                "translate_time_s": payload.get("translate_time_s"),
                "generation_tps": payload["generation_tps"],
                "text": payload["text"],
                "translated_text": payload.get("translated_text"),
                "segments": payload["segments"],
                "txt_path": str(txt_path),
                "json_path": str(json_path),
            }
            if save_srt:
                srt_path = self.transcript_service.save_srt(
                    stem=stem,
                    segments=payload.get("segments") or [],
                    max_chars=max_chars,
                )
                updates["srt_path"] = str(srt_path)
                if proofread and self.srt_proofread_service is not None:
                    try:
                        pr = self.srt_proofread_service.proofread_srt(
                            srt_path.read_text(encoding="utf-8"),
                            language=language,
                            llm_model=llm_model,
                        )
                        if pr is not None:
                            cleaned_path = srt_path.with_suffix(".cleaned.srt")
                            cleaned_path.write_text(pr["srt_text"], encoding="utf-8")
                            updates["cleaned_srt_path"] = str(cleaned_path)
                            updates["proofread_time_s"] = pr["proofread_time_s"]
                    except Exception as exc:
                        logger.warning("SRT LLM proofreading skipped due to error: %s", exc)
            self._update_job(job_id, **updates)
        except Exception as exc:
            self._update_job(job_id, status=JobStatus.failed, error=str(exc))

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False)
