"""Integration tests for FastAPI REST endpoints, WebSockets, and FastMCP tool parity."""

from __future__ import annotations

import asyncio
from pathlib import Path
import sys
import time
from typing import Any

from fastapi.testclient import TestClient
import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.config import DEFAULT_TRANSLATE_MODEL, MODEL_ALIASES, TRANSLATE_MODEL_ALIASES
from app.main import app
from app.mcp.server import mcp
from app.services.job_service import JobService
from app.services.transcript_service import TranscriptService


class StubDownloadService:
    """In-memory stub for DownloadService avoiding yt-dlp / network calls."""

    def __init__(self, download_dir: Path) -> None:
        self.download_dir = download_dir

    def download_youtube_audio(self, url: str) -> tuple[Path, str]:
        wav_path = self.download_dir / "stub123_Demo_Video.wav"
        wav_path.write_bytes(b"RIFFstub")
        return wav_path, "Demo Video"

    def normalize_to_wav(self, src_path: Path, dst_path: Path) -> Path:
        dst_path.write_bytes(b"RIFFstub")
        return dst_path

    def fetch_youtube_info(self, url: str) -> dict[str, str | None]:
        return {
            "video_id": "stub123",
            "title": "Demo Video",
            "duration": "10",
            "language": "zh",
        }


class StubModelService:
    """Stub for ModelService avoiding real MLX GPU model loads and inference."""

    def __init__(self) -> None:
        self._active_model_id: str | None = None

    @property
    def active_model_id(self) -> str | None:
        return self._active_model_id

    @staticmethod
    def resolve_model(model_arg: str) -> str:
        return MODEL_ALIASES.get(model_arg, model_arg)

    def switch_model(self, model_arg: str) -> tuple[str, float]:
        self._active_model_id = self.resolve_model(model_arg)
        return self._active_model_id, 0.01

    def transcribe(
        self,
        audio_path: Path,
        model_arg: str = "2b",
        language: str = "zh",
        punctuation: bool = True,
        vad: bool = True,
        max_tokens: int = 512,
        vad_merge_gap_s: float | None = None,
        vad_max_chunk_s: float | None = None,
    ) -> dict[str, Any]:
        model_id = self.resolve_model(model_arg)
        self._active_model_id = model_id
        return {
            "model": model_id,
            "language": language,
            "load_time_s": 0.01,
            "infer_time_s": 0.05,
            "generation_tps": 120.0,
            "text": "大家好，欢迎收看今天的视频。这是第二段字幕。",
            "segments": [
                {"text": "大家好，欢迎收看今天的视频。", "start": 0.0, "end": 2.5},
                {"text": "这是第二段字幕。", "start": 2.8, "end": 5.25},
            ],
        }


class StubTranslationService:
    """Stub for TranslationService avoiding real MLX LLM loads."""

    def __init__(self) -> None:
        self.model_id = DEFAULT_TRANSLATE_MODEL

    @staticmethod
    def resolve_model_id(model: str | None) -> str:
        if not model:
            return DEFAULT_TRANSLATE_MODEL
        return TRANSLATE_MODEL_ALIASES.get(model.lower(), model)

    def switch_model(self, model: str) -> tuple[str, float]:
        self.model_id = self.resolve_model_id(model)
        return self.model_id, 0.01


@pytest.fixture()
def client(tmp_path: Path):
    """Provide a FastAPI TestClient wired with isolated stub services."""
    downloads_dir = tmp_path / "downloads"
    outputs_dir = tmp_path / "outputs"
    downloads_dir.mkdir()
    outputs_dir.mkdir()

    stub_download = StubDownloadService(downloads_dir)
    stub_model = StubModelService()
    stub_translation = StubTranslationService()
    transcript_service = TranscriptService(output_dir=outputs_dir)
    job_service = JobService(
        download_service=stub_download,  # type: ignore[arg-type]
        model_service=stub_model,  # type: ignore[arg-type]
        transcript_service=transcript_service,
        translation_service=None,
    )

    with TestClient(app) as test_client:
        app.state.download_service = stub_download
        app.state.model_service = stub_model
        app.state.translation_service = stub_translation
        app.state.transcript_service = transcript_service
        app.state.job_service = job_service
        try:
            yield test_client
        finally:
            job_service.shutdown()


def test_health_endpoint(client: TestClient) -> None:
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert "2b" in body["available_aliases"]
    assert "nano" in body["available_aliases"]
    assert body["active_translate_model"] == DEFAULT_TRANSLATE_MODEL
    assert set(body["available_translate_aliases"].keys()) >= {"0.8b", "2b", "8b"}


def test_switch_translate_model_endpoint(client: TestClient) -> None:
    for alias in ("2b", "8b", "0.8b"):
        resp = client.post("/api/v1/models/translate/switch", json={"model": alias})
        assert resp.status_code == 200
        body = resp.json()
        assert body["active_model"] == TRANSLATE_MODEL_ALIASES[alias]


def test_obs_stream_config_accepts_translate_model(client: TestClient) -> None:
    for alias in ("2b", "8b"):
        resp = client.post(
            "/api/v1/obs/stream/config",
            json={"translate_to": "zh-TW", "translate_model": alias},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["translate_to"] == "zh-TW"
        assert body["translate_model"] == alias


@pytest.mark.parametrize("path", ["/", "/meetings", "/obs", "/subtitles"])
def test_legacy_static_html_routes_removed(client: TestClient, path: str) -> None:
    resp = client.get(path)
    assert resp.status_code == 404


def test_docs_endpoint_available(client: TestClient) -> None:
    resp = client.get("/docs")
    assert resp.status_code == 200
    assert "text/html" in resp.headers.get("content-type", "")


def test_ws_subtitles_ready(client: TestClient) -> None:
    with client.websocket_connect("/api/v1/ws/subtitles") as ws:
        msg = ws.receive_json()
        assert msg == {"type": "ready"}


def test_obs_stream_status_fields(client: TestClient) -> None:
    resp = client.get("/api/v1/obs/stream/status")
    assert resp.status_code == 200
    body = resp.json()
    assert "chunks_received" in body
    assert "last_rms" in body
    assert "model" in body
    assert body["running"] is False
    assert body["chunks_received"] == 0
    assert body["last_rms"] == 0.0
    assert body["model"] == "2b"


def test_upload_srt_job_lifecycle_and_download(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr("app.routers.jobs.DOWNLOAD_DIR", uploads_dir)

    create_resp = client.post(
        "/api/v1/jobs/upload/srt",
        files={"file": ("sample_video.mp4", b"fake-mp4-bytes", "video/mp4")},
        data={
            "language": "zh",
            "model": "2b",
            "traditional_chinese": "true",
        },
    )
    assert create_resp.status_code == 200
    job = create_resp.json()
    job_id = job["job_id"]
    assert job["source_type"] == "upload_srt"

    deadline = time.monotonic() + 5.0
    polled = job
    while time.monotonic() < deadline:
        poll_resp = client.get(f"/api/v1/jobs/{job_id}")
        assert poll_resp.status_code == 200
        polled = poll_resp.json()
        if polled["status"] in ("completed", "failed"):
            break
        time.sleep(0.02)

    assert polled["status"] == "completed", f"Job did not complete: {polled}"
    assert polled["srt_path"] is not None
    assert Path(polled["srt_path"]).is_relative_to(tmp_path)

    dl_resp = client.get(f"/api/v1/jobs/{job_id}/download?format=srt")
    assert dl_resp.status_code == 200
    srt_content = dl_resp.text
    assert "1\n00:00:00,000 --> 00:00:02,500\n" in srt_content
    assert "2\n00:00:02,800 --> 00:00:05,250\n" in srt_content
    assert "歡迎" in srt_content
    assert "這是第二段字幕" in srt_content


def test_unknown_job_returns_404(client: TestClient) -> None:
    assert client.get("/api/v1/jobs/does-not-exist").status_code == 404
    assert (
        client.get("/api/v1/jobs/does-not-exist/download?format=srt").status_code
        == 404
    )


def test_proofread_transcript_endpoint(client: TestClient) -> None:
    class _StubProofreadService:
        def proofread_transcript(self, text: str, **kwargs: Any) -> dict[str, Any]:
            return {
                "text": f"## 潤稿結果\n\n{text}\n",
                "llm_model": "stub-llm",
                "proofread_time_s": 0.12,
                "chunks_count": 1,
            }

    app.state.srt_proofread_service = _StubProofreadService()
    resp = client.post(
        "/api/v1/transcripts/proofread",
        json={"text": "大家好今天來聊 AI", "title": "AI 講座", "language": "zh"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["llm_model"] == "stub-llm"
    assert body["chunks_count"] == 1
    assert "## 潤稿結果" in body["text"]


def test_fastmcp_tool_parity() -> None:
    tools = asyncio.run(mcp.list_tools())
    tool_names = {tool.name for tool in tools}
    expected = {
        "get_youtube_info",
        "list_models",
        "switch_model",
        "switch_translate_model",
        "transcribe_youtube",
        "transcribe_file_srt",
        "transcribe_file",
        "translate_text",
        "proofread_transcript",
    }
    assert expected.issubset(tool_names)
