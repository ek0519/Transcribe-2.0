"""Service for managing background transcription jobs."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
import threading
import uuid

from app.schemas import JobResponse, JobStatus, YouTubeJobRequest, YouTubeSrtRequest
from app.services.download_service import DownloadService
from app.services.model_service import ModelService
from app.services.transcript_service import TranscriptService
from app.services.translation_service import TranslationService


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
    ) -> None:
        self.download_service = download_service
        self.model_service = model_service
        self.transcript_service = transcript_service
        self.translation_service = translation_service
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
            job = self._jobs[job_id]
            self._jobs[job_id] = job.model_copy(
                update={**updates, "updated_at": _now()}
            )

    def submit_youtube_job(self, req: YouTubeJobRequest) -> JobResponse:
        job_id = uuid.uuid4().hex[:12]
        now = _now()
        job = JobResponse(
            job_id=job_id,
            status=JobStatus.queued,
            source_type="youtube",
            source=req.url,
            model=self.model_service.resolve_model(req.model),
            language=req.language,
            traditional_chinese=req.traditional_chinese,
            translate_to=req.translate_to,
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._jobs[job_id] = job

        self._executor.submit(self._run_youtube_job, job_id, req)
        return job

    def submit_youtube_srt_job(self, req: YouTubeSrtRequest) -> JobResponse:
        job_id = uuid.uuid4().hex[:12]
        now = _now()
        job = JobResponse(
            job_id=job_id,
            status=JobStatus.queued,
            source_type="youtube_srt",
            source=req.url,
            model=self.model_service.resolve_model(req.model),
            language=req.language,
            traditional_chinese=req.traditional_chinese,
            translate_to=None,
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._jobs[job_id] = job

        self._executor.submit(self._run_youtube_srt_job, job_id, req)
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
    ) -> JobResponse:
        job_id = uuid.uuid4().hex[:12]
        now = _now()
        job = JobResponse(
            job_id=job_id,
            status=JobStatus.queued,
            source_type="upload",
            source=filename,
            title=Path(filename).stem,
            model=self.model_service.resolve_model(model),
            language=language,
            traditional_chinese=traditional_chinese,
            translate_to=translate_to,
            created_at=now,
            updated_at=now,
        )
        with self._lock:
            self._jobs[job_id] = job

        self._executor.submit(
            self._run_upload_job,
            job_id,
            raw_path,
            filename,
            model,
            language,
            punctuation,
            vad,
            max_tokens,
            traditional_chinese,
            translate_to,
        )
        return job

    def _run_youtube_job(self, job_id: str, req: YouTubeJobRequest) -> None:
        try:
            self._update_job(job_id, status=JobStatus.downloading)
            wav_path, title = self.download_service.download_youtube_audio(req.url)
            self._update_job(job_id, status=JobStatus.transcribing, title=title)

            payload = self.model_service.transcribe(
                audio_path=wav_path,
                model_arg=req.model,
                language=req.language,
                punctuation=req.punctuation,
                vad=req.vad,
                max_tokens=req.max_tokens,
            )
            payload["title"] = title
            payload["source"] = req.url
            payload["audio"] = str(wav_path)

            if req.translate_to and self.translation_service is not None:
                tr = self.translation_service.translate(
                    payload["text"],
                    target_lang=req.translate_to,
                    source_lang=req.language,
                )
                payload["translate_to"] = req.translate_to
                payload["translated_text"] = tr["text"]
                payload["translate_time_s"] = tr["translate_time_s"]

            txt_path, json_path, payload = self.transcript_service.postprocess_and_save(
                stem=wav_path.stem,
                payload=payload,
                language=req.language,
                traditional_chinese=req.traditional_chinese,
            )
            self._update_job(
                job_id,
                status=JobStatus.completed,
                load_time_s=payload["load_time_s"],
                infer_time_s=payload["infer_time_s"],
                translate_time_s=payload.get("translate_time_s"),
                generation_tps=payload["generation_tps"],
                text=payload["text"],
                translated_text=payload.get("translated_text"),
                segments=payload["segments"],
                txt_path=str(txt_path),
                json_path=str(json_path),
            )
        except Exception as exc:
            self._update_job(job_id, status=JobStatus.failed, error=str(exc))

    def _run_youtube_srt_job(self, job_id: str, req: YouTubeSrtRequest) -> None:
        try:
            self._update_job(job_id, status=JobStatus.downloading)
            wav_path, title = self.download_service.download_youtube_audio(req.url)
            self._update_job(job_id, status=JobStatus.transcribing, title=title)

            payload = self.model_service.transcribe(
                audio_path=wav_path,
                model_arg=req.model,
                language=req.language,
                punctuation=True,
                vad=True,
                max_tokens=512,
                vad_merge_gap_s=req.vad_merge_gap_s,
                vad_max_chunk_s=req.vad_max_chunk_s,
            )
            payload["title"] = title
            payload["source"] = req.url
            payload["audio"] = str(wav_path)

            txt_path, json_path, payload = self.transcript_service.postprocess_and_save(
                stem=wav_path.stem,
                payload=payload,
                language=req.language,
                traditional_chinese=req.traditional_chinese,
            )
            srt_path = self.transcript_service.save_srt(
                stem=wav_path.stem,
                segments=payload.get("segments") or [],
                max_chars=req.max_chars,
            )
            self._update_job(
                job_id,
                status=JobStatus.completed,
                load_time_s=payload["load_time_s"],
                infer_time_s=payload["infer_time_s"],
                generation_tps=payload["generation_tps"],
                text=payload["text"],
                segments=payload["segments"],
                txt_path=str(txt_path),
                json_path=str(json_path),
                srt_path=str(srt_path),
            )
        except Exception as exc:
            self._update_job(job_id, status=JobStatus.failed, error=str(exc))

    def _run_upload_job(
        self,
        job_id: str,
        raw_path: Path,
        filename: str,
        model: str,
        language: str,
        punctuation: bool,
        vad: bool,
        max_tokens: int,
        traditional_chinese: bool,
        translate_to: str | None = None,
    ) -> None:
        try:
            self._update_job(job_id, status=JobStatus.downloading)
            wav_path = raw_path.with_suffix(".wav")
            if raw_path.suffix.lower() != ".wav":
                self.download_service.normalize_to_wav(raw_path, wav_path)
            else:
                wav_path = raw_path

            self._update_job(job_id, status=JobStatus.transcribing)
            payload = self.model_service.transcribe(
                audio_path=wav_path,
                model_arg=model,
                language=language,
                punctuation=punctuation,
                vad=vad,
                max_tokens=max_tokens,
            )
            title = Path(filename).stem
            payload["title"] = title
            payload["source"] = filename
            payload["audio"] = str(wav_path)

            if translate_to and self.translation_service is not None:
                tr = self.translation_service.translate(
                    payload["text"],
                    target_lang=translate_to,
                    source_lang=language,
                )
                payload["translate_to"] = translate_to
                payload["translated_text"] = tr["text"]
                payload["translate_time_s"] = tr["translate_time_s"]

            txt_path, json_path, payload = self.transcript_service.postprocess_and_save(
                stem=f"{job_id}_{title}",
                payload=payload,
                language=language,
                traditional_chinese=traditional_chinese,
            )
            self._update_job(
                job_id,
                status=JobStatus.completed,
                load_time_s=payload["load_time_s"],
                infer_time_s=payload["infer_time_s"],
                translate_time_s=payload.get("translate_time_s"),
                generation_tps=payload["generation_tps"],
                text=payload["text"],
                translated_text=payload.get("translated_text"),
                segments=payload["segments"],
                txt_path=str(txt_path),
                json_path=str(json_path),
            )
        except Exception as exc:
            self._update_job(job_id, status=JobStatus.failed, error=str(exc))

    def _run_youtube_srt_job(self, job_id: str, req: YouTubeSrtRequest) -> None:
        try:
            self._update_job(job_id, status=JobStatus.downloading)
            wav_path, title = self.download_service.download_youtube_audio(req.url)
            self._update_job(job_id, status=JobStatus.transcribing, title=title)

            payload = self.model_service.transcribe(
                audio_path=wav_path,
                model_arg=req.model,
                language=req.language,
                punctuation=True,
                vad=True,
                max_tokens=512,
                vad_merge_gap_s=req.vad_merge_gap_s,
                vad_max_chunk_s=req.vad_max_chunk_s,
            )
            payload["title"] = title
            payload["source"] = req.url
            payload["audio"] = str(wav_path)

            txt_path, json_path, payload = self.transcript_service.postprocess_and_save(
                stem=wav_path.stem,
                payload=payload,
                language=req.language,
                traditional_chinese=req.traditional_chinese,
            )
            srt_path = self.transcript_service.save_srt(
                stem=wav_path.stem,
                segments=payload.get("segments") or [],
                max_chars=req.max_chars,
            )
            self._update_job(
                job_id,
                status=JobStatus.completed,
                load_time_s=payload["load_time_s"],
                infer_time_s=payload["infer_time_s"],
                generation_tps=payload["generation_tps"],
                text=payload["text"],
                segments=payload["segments"],
                txt_path=str(txt_path),
                json_path=str(json_path),
                srt_path=str(srt_path),
            )
        except Exception as exc:
            self._update_job(job_id, status=JobStatus.failed, error=str(exc))

    def shutdown(self) -> None:
        self._executor.shutdown(wait=False)
