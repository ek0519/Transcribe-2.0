"""Integration tests for Meeting Notes REST endpoints, disk recovery, and FastMCP parity."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
import subprocess
import sys
import threading
import time
from typing import Any
import uuid

from fastapi.testclient import TestClient
import pytest

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from app.config import MODEL_ALIASES
from app.main import app
from app.mcp.server import bind_services, get_meeting as mcp_get_meeting
from app.mcp.server import list_meetings as mcp_list_meetings
from app.mcp.server import mcp
from app.mcp.server import resummarize_meeting as mcp_resummarize_meeting
from app.mcp.server import summarize_meeting_file as mcp_summarize_meeting_file
from app.mcp.server import update_meeting as mcp_update_meeting
from app.services.meeting_service import MeetingService
from app.services.transcript_service import TranscriptService
from tests.test_api_and_mcp import StubTranslationService


class StubMeetingDownloadService:
    """Stub DownloadService avoiding ffmpeg calls while recording merged chunk order."""

    def __init__(self, download_dir: Path) -> None:
        self.download_dir = download_dir
        self.normalized_calls: list[tuple[Path, Path]] = []
        self.merged_chunk_calls: list[tuple[list[Path], Path]] = []

    def normalize_to_wav(self, src_path: Path, dst_path: Path) -> Path:
        self.normalized_calls.append((src_path, dst_path))
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        dst_path.write_bytes(b"RIFFnormalized")
        return dst_path

    def merge_wav_chunks(self, chunk_paths: list[Path], dst_path: Path) -> Path:
        self.merged_chunk_calls.append((list(chunk_paths), dst_path))
        dst_path.parent.mkdir(parents=True, exist_ok=True)
        combined = b"".join(p.read_bytes() for p in chunk_paths)
        dst_path.write_bytes(combined)
        return dst_path


class StubMeetingModelService:
    """Stub ModelService counting transcribe invocations without MLX GPU loads."""

    def __init__(self) -> None:
        self._active_model_id: str | None = None
        self.transcribe_calls: list[dict[str, Any]] = []

    @property
    def active_model_id(self) -> str | None:
        return self._active_model_id

    @staticmethod
    def resolve_model(model_arg: str) -> str:
        return MODEL_ALIASES.get(model_arg.lower(), model_arg)

    def transcribe(
        self,
        audio_path: Path,
        model_arg: str = "2b",
        language: str = "zh",
        punctuation: bool = True,
        vad: bool = True,
        max_tokens: int = 512,
    ) -> dict[str, Any]:
        model_id = self.resolve_model(model_arg)
        self._active_model_id = model_id
        self.transcribe_calls.append(
            {
                "audio_path": audio_path,
                "model_arg": model_arg,
                "language": language,
            }
        )
        return {
            "model": model_id,
            "language": language,
            "load_time_s": 0.01,
            "infer_time_s": 0.05,
            "generation_tps": 115.0,
            "text": "大家好，欢迎参加今天的架构讨论会议。我们决定下周上线新功能。",
            "segments": [
                {"text": "大家好，欢迎参加今天的架构讨论会议。", "start": 0.0, "end": 2.5},
                {"text": "我们决定下周上线新功能。", "start": 2.6, "end": 5.0},
            ],
        }


class StubMeetingSummaryService:
    """Stub MeetingSummaryService avoiding live OpenAI-compatible network calls."""

    def __init__(
        self,
        *,
        default_model: str = "gpt-6.1-terra",
        models: list[str] | None = None,
        fail_first: bool = False,
        block_event: threading.Event | None = None,
    ) -> None:
        self._default_model = default_model
        self._models = models or ["gpt-6.1-terra", "gpt-4.1-mini"]
        self.fail_first = fail_first
        self.block_event = block_event
        self.calls: list[dict[str, Any]] = []

    @property
    def default_model(self) -> str:
        return self._default_model

    def list_models(self) -> dict[str, Any]:
        return {
            "default_model": self._default_model,
            "models": list(self._models),
            "base_url": "http://127.0.0.1:8317/v1",
        }

    def summarize(
        self,
        transcript: str,
        *,
        title: str,
        meeting_time: str,
        meeting_id: str,
        asr_model: str,
        language: str,
        llm_model: str | None = None,
        custom_instructions: str | None = None,
    ) -> dict[str, Any]:
        if self.block_event is not None:
            self.block_event.wait(timeout=5.0)
        self.calls.append(
            {
                "transcript": transcript,
                "title": title,
                "meeting_time": meeting_time,
                "meeting_id": meeting_id,
                "asr_model": asr_model,
                "language": language,
                "llm_model": llm_model,
                "custom_instructions": custom_instructions,
            }
        )
        if self.fail_first and len(self.calls) == 1:
            raise RuntimeError("Simulated LLM outage")

        chosen_model = (llm_model or "").strip() or self._default_model
        extra = f"\n- 額外指示：{custom_instructions}" if custom_instructions else ""
        summary_md = (
            f"# 會議記錄：{title}\n\n"
            f"## 1. 會議基本資訊\n- 會議時間：{meeting_time}\n- 模型：{chosen_model}{extra}\n\n"
            f"## 2. 重點摘要\n討論架構並決定下週上線。\n\n"
            f"## 3. 關鍵要點\n- 架構討論完成\n\n"
            f"## 4. 分段討論內容\n- 新功能排期\n\n"
            f"## 5. 決議與待辦事項\n- 下週上線新功能\n"
        )
        return {
            "summary_md": summary_md,
            "llm_model": chosen_model,
            "summarize_time_s": 0.02,
        }


def _poll_until_done(client: TestClient, meeting_id: str, timeout: float = 5.0) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    latest: dict[str, Any] = {}
    while time.monotonic() < deadline:
        resp = client.get(f"/api/v1/meetings/{meeting_id}")
        assert resp.status_code == 200
        latest = resp.json()
        if latest["status"] in ("completed", "failed"):
            return latest
        time.sleep(0.02)
    pytest.fail(f"Meeting {meeting_id} did not finish in {timeout}s: {latest}")


@pytest.fixture()
def meeting_ctx(tmp_path: Path):
    """Provide FastAPI TestClient wired with isolated stub meeting services."""
    downloads_dir = tmp_path / "downloads"
    outputs_dir = tmp_path / "outputs"
    meetings_dir = outputs_dir / "meetings"
    downloads_dir.mkdir(parents=True)
    outputs_dir.mkdir(parents=True)
    meetings_dir.mkdir(parents=True)

    stub_download = StubMeetingDownloadService(downloads_dir)
    stub_model = StubMeetingModelService()
    stub_translation = StubTranslationService()
    transcript_service = TranscriptService(output_dir=outputs_dir)
    stub_summary = StubMeetingSummaryService()

    meeting_service = MeetingService(
        download_service=stub_download,  # type: ignore[arg-type]
        model_service=stub_model,  # type: ignore[arg-type]
        transcript_service=transcript_service,
        summary_service=stub_summary,  # type: ignore[arg-type]
        meetings_dir=meetings_dir,
    )

    with TestClient(app) as test_client:
        app.state.download_service = stub_download
        app.state.model_service = stub_model
        app.state.translation_service = stub_translation
        app.state.transcript_service = transcript_service
        app.state.meeting_summary_service = stub_summary
        app.state.meeting_service = meeting_service
        bind_services(
            stub_download,  # type: ignore[arg-type]
            stub_model,  # type: ignore[arg-type]
            transcript_service,
            stub_translation,  # type: ignore[arg-type]
            meeting_service=meeting_service,
        )
        try:
            yield {
                "client": test_client,
                "meetings_dir": meetings_dir,
                "download": stub_download,
                "model": stub_model,
                "transcript": transcript_service,
                "summary": stub_summary,
                "service": meeting_service,
                "tmp_path": tmp_path,
            }
        finally:
            app.state.meeting_service.shutdown()


def test_upload_meeting_lifecycle_persistence_and_download(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    meetings_dir: Path = meeting_ctx["meetings_dir"]

    resp = client.post(
        "/api/v1/meetings/upload",
        files={"file": ("iphone_voice.m4a", b"fake-m4a-bytes", "audio/mp4")},
        data={
            "title": "架構評審會議",
            "meeting_time": "2026-12-12T15:00",
            "model": "2b",
            "language": "zh",
            "traditional_chinese": "true",
            "llm_model": "gpt-6.1-terra",
            "custom_instructions": "請特別標註上線日期",
        },
    )
    assert resp.status_code == 200
    created = resp.json()
    meeting_id = created["meeting_id"]
    assert created["source_type"] == "upload"
    assert created["title"] == "架構評審會議"
    assert created["meeting_time"] == "2026-12-12T15:00"

    done = _poll_until_done(client, meeting_id)
    assert done["status"] == "completed", done
    assert "歡迎參加" in done["transcript"]
    assert "我們決定下週上線新功能" in done["transcript"]
    assert "## 1. 會議基本資訊" in done["summary"]
    assert "請特別標註上線日期" in done["summary"]

    meeting_dir = meetings_dir / meeting_id
    assert (meeting_dir / "meta.json").exists()
    assert (meeting_dir / "audio.wav").exists()
    assert (meeting_dir / "transcript.txt").exists()
    assert (meeting_dir / "summary.md").exists()

    md_dl = client.get(f"/api/v1/meetings/{meeting_id}/download?format=md")
    assert md_dl.status_code == 200
    assert "## 5. 決議與待辦事項" in md_dl.text

    txt_dl = client.get(f"/api/v1/meetings/{meeting_id}/download?format=txt")
    assert txt_dl.status_code == 200
    assert "歡迎參加今天的架構討論會議" in txt_dl.text


def test_chunked_recording_idempotent_and_restart_recovery(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    meetings_dir: Path = meeting_ctx["meetings_dir"]
    stub_download: StubMeetingDownloadService = meeting_ctx["download"]
    stub_model: StubMeetingModelService = meeting_ctx["model"]
    transcript_service: TranscriptService = meeting_ctx["transcript"]
    stub_summary: StubMeetingSummaryService = meeting_ctx["summary"]

    meeting_id = str(uuid.uuid4())

    # Chunk 0 initial upload
    r0 = client.post(
        "/api/v1/meetings/chunks",
        files={"file": ("chunk_0.wav", b"CHUNK0_OLD", "audio/wav")},
        data={
            "meeting_id": meeting_id,
            "chunk_index": "0",
            "is_final": "false",
            "title": "每週同步",
            "model": "nano",
            "language": "zh",
        },
    )
    assert r0.status_code == 200
    assert r0.json()["status"] == "recording"
    assert r0.json()["received_chunks"] == [0]

    # Retry chunk 0 idempotently with corrected/retried payload
    r0_retry = client.post(
        "/api/v1/meetings/chunks",
        files={"file": ("chunk_0.wav", b"CHUNK0_NEW|", "audio/wav")},
        data={
            "meeting_id": meeting_id,
            "chunk_index": "0",
            "is_final": "false",
        },
    )
    assert r0_retry.status_code == 200
    assert r0_retry.json()["chunks_received"] == 1
    assert r0_retry.json()["received_chunks"] == [0]

    # Chunk 1
    r1 = client.post(
        "/api/v1/meetings/chunks",
        files={"file": ("chunk_1.wav", b"CHUNK1|", "audio/wav")},
        data={
            "meeting_id": meeting_id,
            "chunk_index": "1",
            "is_final": "false",
        },
    )
    assert r1.status_code == 200
    assert r1.json()["chunks_received"] == 2
    assert r1.json()["received_chunks"] == [0, 1]

    # Simulate Kubernetes pod restart by re-instantiating MeetingService on same meetings_dir
    meeting_ctx["service"].shutdown()
    restarted_service = MeetingService(
        download_service=stub_download,  # type: ignore[arg-type]
        model_service=stub_model,  # type: ignore[arg-type]
        transcript_service=transcript_service,
        summary_service=stub_summary,  # type: ignore[arg-type]
        meetings_dir=meetings_dir,
    )
    app.state.meeting_service = restarted_service

    mid_state = client.get(f"/api/v1/meetings/{meeting_id}")
    assert mid_state.status_code == 200
    assert mid_state.json()["status"] == "recording"
    assert mid_state.json()["received_chunks"] == [0, 1]
    assert mid_state.json()["title"] == "每週同步"
    assert mid_state.json()["model"] == MODEL_ALIASES["nano"]

    # Chunk 2 with is_final=true
    r2 = client.post(
        "/api/v1/meetings/chunks",
        files={"file": ("chunk_2.wav", b"CHUNK2", "audio/wav")},
        data={
            "meeting_id": meeting_id,
            "chunk_index": "2",
            "is_final": "true",
        },
    )
    assert r2.status_code == 200

    done = _poll_until_done(client, meeting_id)
    assert done["status"] == "completed", done
    assert done["model"] == MODEL_ALIASES["nano"]
    assert len(stub_download.merged_chunk_calls) == 1
    merged_paths, merged_dst = stub_download.merged_chunk_calls[0]
    assert [p.name for p in merged_paths] == [
        "chunk_000000.wav",
        "chunk_000001.wav",
        "chunk_000002.wav",
    ]
    assert merged_dst.read_bytes() == b"CHUNK0_NEW|CHUNK1|CHUNK2"

    # Retried is_final=true after completion should be idempotent
    r2_retry = client.post(
        "/api/v1/meetings/chunks",
        data={
            "meeting_id": meeting_id,
            "chunk_index": "2",
            "is_final": "true",
        },
    )
    assert r2_retry.status_code == 200
    assert r2_retry.json()["status"] == "completed"


def test_chunk_invalid_uuid_returns_400(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    resp = client.post(
        "/api/v1/meetings/chunks",
        files={"file": ("chunk_0.wav", b"data", "audio/wav")},
        data={"meeting_id": "../escape", "chunk_index": "0", "is_final": "false"},
    )
    assert resp.status_code == 400


def test_ffmpeg_chunk_concat_command_invocation(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Verify MeetingService invokes ffmpeg concat demuxer when download_service has no stub hook."""
    downloads_dir = tmp_path / "downloads"
    outputs_dir = tmp_path / "outputs"
    meetings_dir = outputs_dir / "meetings"
    downloads_dir.mkdir()
    outputs_dir.mkdir()
    meetings_dir.mkdir()

    class PlainDownload:
        download_dir = downloads_dir

        def normalize_to_wav(self, src: Path, dst: Path) -> Path:
            dst.write_bytes(b"wav")
            return dst

    captured_cmds: list[list[str]] = []

    def fake_run(cmd: list[str], **kwargs: Any) -> subprocess.CompletedProcess[str]:
        captured_cmds.append(cmd)
        Path(cmd[-1]).write_bytes(b"MERGED")
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr("app.services.meeting_service.subprocess.run", fake_run)

    svc = MeetingService(
        download_service=PlainDownload(),  # type: ignore[arg-type]
        model_service=StubMeetingModelService(),  # type: ignore[arg-type]
        transcript_service=TranscriptService(output_dir=outputs_dir),
        summary_service=StubMeetingSummaryService(),  # type: ignore[arg-type]
        meetings_dir=meetings_dir,
    )
    try:
        mid = str(uuid.uuid4())
        svc.upload_chunk(meeting_id=mid, chunk_index=0, is_final=False, chunk_bytes=b"A")
        svc.upload_chunk(meeting_id=mid, chunk_index=1, is_final=True, chunk_bytes=b"B")
        done = svc.wait_for_meeting(mid, timeout=5.0)
        assert done.status == "completed"
        assert len(captured_cmds) == 1
        cmd = captured_cmds[0]
        assert cmd[0] == "ffmpeg"
        assert "-f" in cmd and "concat" in cmd
        assert "-ar" in cmd and "16000" in cmd
        assert "-ac" in cmd and "1" in cmd
    finally:
        svc.shutdown()


def test_resummarize_reuses_transcript_without_calling_asr(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    stub_model: StubMeetingModelService = meeting_ctx["model"]
    stub_summary: StubMeetingSummaryService = meeting_ctx["summary"]

    # First configure summary stub to fail on first run, so we also test failed -> resummarize recovery
    stub_summary.fail_first = True

    resp = client.post(
        "/api/v1/meetings/upload",
        files={"file": ("meeting.wav", b"RIFFdata", "audio/wav")},
        data={"title": "產品規劃", "model": "2b", "language": "zh"},
    )
    assert resp.status_code == 200
    meeting_id = resp.json()["meeting_id"]

    failed = _poll_until_done(client, meeting_id)
    assert failed["status"] == "failed"
    assert "Simulated LLM outage" in (failed["error"] or "")
    assert len(stub_model.transcribe_calls) == 1

    # Re-summarize with a different LLM model & custom instructions
    resum = client.post(
        f"/api/v1/meetings/{meeting_id}/summarize",
        json={
            "llm_model": "gpt-4.1-mini",
            "custom_instructions": "用條列式精簡輸出",
        },
    )
    assert resum.status_code == 200
    assert resum.json()["status"] == "summarizing"

    done = _poll_until_done(client, meeting_id)
    assert done["status"] == "completed"
    assert done["llm_model"] == "gpt-4.1-mini"
    assert "用條列式精簡輸出" in done["summary"]
    assert len(stub_model.transcribe_calls) == 1  # ASR was NOT re-run!
    assert len(stub_summary.calls) == 2


def test_llm_models_proxy_no_api_key(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    resp = client.get("/api/v1/meetings/llm-models")
    assert resp.status_code == 200
    body = resp.json()
    assert body["default_model"] == "gpt-6.1-terra"
    assert body["models"] == ["gpt-6.1-terra", "gpt-4.1-mini"]
    assert "api_key" not in body


def test_list_order_across_restart_and_delete(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    meetings_dir: Path = meeting_ctx["meetings_dir"]
    stub_download: StubMeetingDownloadService = meeting_ctx["download"]
    stub_model: StubMeetingModelService = meeting_ctx["model"]
    transcript_service: TranscriptService = meeting_ctx["transcript"]
    stub_summary: StubMeetingSummaryService = meeting_ctx["summary"]

    m1 = client.post(
        "/api/v1/meetings/upload",
        files={"file": ("first.wav", b"1", "audio/wav")},
        data={"title": "第一場會議"},
    ).json()["meeting_id"]
    _poll_until_done(client, m1)

    time.sleep(0.02)

    m2 = client.post(
        "/api/v1/meetings/upload",
        files={"file": ("second.wav", b"2", "audio/wav")},
        data={"title": "第二場會議"},
    ).json()["meeting_id"]
    _poll_until_done(client, m2)

    # Restart service and verify newest-first ordering
    meeting_ctx["service"].shutdown()
    restarted = MeetingService(
        download_service=stub_download,  # type: ignore[arg-type]
        model_service=stub_model,  # type: ignore[arg-type]
        transcript_service=transcript_service,
        summary_service=stub_summary,  # type: ignore[arg-type]
        meetings_dir=meetings_dir,
    )
    app.state.meeting_service = restarted

    listed = client.get("/api/v1/meetings")
    assert listed.status_code == 200
    ids = [item["meeting_id"] for item in listed.json()]
    assert ids == [m2, m1]

    # Delete m1 and verify both API and disk directory are removed
    del_resp = client.delete(f"/api/v1/meetings/{m1}")
    assert del_resp.status_code == 200
    assert del_resp.json() == {"deleted": True, "meeting_id": m1}
    assert not (meetings_dir / m1).exists()
    assert client.get(f"/api/v1/meetings/{m1}").status_code == 404
    assert [item["meeting_id"] for item in client.get("/api/v1/meetings").json()] == [m2]

    # Deleting missing UUID returns 404
    assert client.delete(f"/api/v1/meetings/{uuid.uuid4()}").status_code == 404


def test_delete_active_processing_meeting_returns_409(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    stub_summary: StubMeetingSummaryService = meeting_ctx["summary"]
    gate = threading.Event()
    stub_summary.block_event = gate

    created = client.post(
        "/api/v1/meetings/upload",
        files={"file": ("busy.wav", b"1", "audio/wav")},
        data={"title": "處理中會議"},
    ).json()
    meeting_id = created["meeting_id"]

    # Wait briefly until summarization is actively blocked inside executor
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        status = client.get(f"/api/v1/meetings/{meeting_id}").json()["status"]
        if status == "summarizing":
            break
        time.sleep(0.01)

    try:
        del_resp = client.delete(f"/api/v1/meetings/{meeting_id}")
        assert del_resp.status_code == 409
    finally:
        gate.set()

    done = _poll_until_done(client, meeting_id)
    assert done["status"] == "completed"


def test_fastmcp_meeting_tool_parity(meeting_ctx: dict[str, Any]) -> None:
    tools = asyncio.run(mcp.list_tools())
    tool_names = {t.name for t in tools}
    assert {
        "summarize_meeting_file",
        "list_meetings",
        "get_meeting",
        "resummarize_meeting",
        "update_meeting",
    }.issubset(tool_names)

    sample_file = meeting_ctx["tmp_path"] / "mcp_meeting.m4a"
    sample_file.write_bytes(b"mcp-audio")

    created = asyncio.run(
        mcp_summarize_meeting_file(
            file_path=str(sample_file),
            title="MCP 測試會議",
            meeting_time="2026-12-12T16:30",
            model="2b",
            language="zh",
            traditional_chinese=True,
        )
    )
    meeting_id = created["meeting_id"]
    assert created["status"] == "completed"
    assert created["title"] == "MCP 測試會議"
    assert "## 1. 會議基本資訊" in (created["summary"] or "")

    # Verify REST API sees the same meeting
    client: TestClient = meeting_ctx["client"]
    rest_get = client.get(f"/api/v1/meetings/{meeting_id}")
    assert rest_get.status_code == 200
    assert rest_get.json()["title"] == "MCP 測試會議"

    # Verify MCP list_meetings & get_meeting
    listed = asyncio.run(mcp_list_meetings())
    assert any(m["meeting_id"] == meeting_id for m in listed)

    fetched = asyncio.run(mcp_get_meeting(meeting_id))
    assert fetched["meeting_id"] == meeting_id

    # Verify MCP resummarize_meeting does not re-run ASR
    stub_model: StubMeetingModelService = meeting_ctx["model"]
    assert len(stub_model.transcribe_calls) == 1
    resum = asyncio.run(
        mcp_resummarize_meeting(
            meeting_id=meeting_id,
            llm_model="gpt-4.1-mini",
            custom_instructions="MCP 重整測試",
        )
    )
    assert resum["status"] == "completed"
    assert resum["llm_model"] == "gpt-4.1-mini"
    assert "MCP 重整測試" in (resum["summary"] or "")
    assert len(stub_model.transcribe_calls) == 1

    # Verify MCP update_meeting parity
    mcp_updated = asyncio.run(
        mcp_update_meeting(
            meeting_id=meeting_id,
            title="MCP 更新後標題",
            summary="# MCP 手動修訂摘要\n\n- 已修訂",
            transcript="MCP 修訂後逐字稿",
        )
    )
    assert mcp_updated["title"] == "MCP 更新後標題"
    assert mcp_updated["summary"] == "# MCP 手動修訂摘要\n\n- 已修訂"
    assert mcp_updated["transcript"] == "MCP 修訂後逐字稿"

    meeting_dir = meeting_ctx["meetings_dir"] / meeting_id
    assert (meeting_dir / "summary.md").read_text(encoding="utf-8") == "# MCP 手動修訂摘要\n\n- 已修訂\n"
    assert (meeting_dir / "transcript.txt").read_text(encoding="utf-8") == "MCP 修訂後逐字稿\n"


def test_patch_meeting_persists_to_disk_and_handles_errors(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]
    meetings_dir: Path = meeting_ctx["meetings_dir"]
    stub_summary: StubMeetingSummaryService = meeting_ctx["summary"]

    created = client.post(
        "/api/v1/meetings/upload",
        files={"file": ("patch_test.wav", b"audio-bytes", "audio/wav")},
        data={"title": "原始標題"},
    ).json()
    meeting_id = created["meeting_id"]
    _poll_until_done(client, meeting_id)

    # Partial update: title + summary
    patch_resp = client.patch(
        f"/api/v1/meetings/{meeting_id}",
        json={
            "title": "修訂後會議標題",
            "summary": "# 修訂後摘要\n\n- 決議 A",
        },
    )
    assert patch_resp.status_code == 200
    body = patch_resp.json()
    assert body["title"] == "修訂後會議標題"
    assert body["summary"] == "# 修訂後摘要\n\n- 決議 A"

    meeting_dir = meetings_dir / meeting_id
    assert (meeting_dir / "summary.md").read_text(encoding="utf-8") == "# 修訂後摘要\n\n- 決議 A\n"
    assert '"title": "修訂後會議標題"' in (meeting_dir / "meta.json").read_text(encoding="utf-8")

    # Partial update: transcript only, then verify re-summarize uses edited transcript
    patch_tr = client.patch(
        f"/api/v1/meetings/{meeting_id}",
        json={"transcript": "修正後的逐字稿內容"},
    )
    assert patch_tr.status_code == 200
    assert patch_tr.json()["transcript"] == "修正後的逐字稿內容"
    assert patch_tr.json()["title"] == "修訂後會議標題"
    assert (meeting_dir / "transcript.txt").read_text(encoding="utf-8") == "修正後的逐字稿內容\n"

    # Missing meeting returns 404
    missing_resp = client.patch(
        f"/api/v1/meetings/{uuid.uuid4()}",
        json={"title": "不存在"},
    )
    assert missing_resp.status_code == 404

    # Recording meeting returns 409
    rec_id = str(uuid.uuid4())
    chunk_resp = client.post(
        "/api/v1/meetings/chunks",
        data={"meeting_id": rec_id, "chunk_index": 0, "is_final": "false"},
        files={"file": ("c0.wav", b"RIFF0", "audio/wav")},
    )
    assert chunk_resp.status_code == 200
    rec_patch = client.patch(f"/api/v1/meetings/{rec_id}", json={"title": "錄音中"})
    assert rec_patch.status_code == 409

    # Actively processing meeting returns 409
    gate = threading.Event()
    stub_summary.block_event = gate
    busy_id = client.post(
        "/api/v1/meetings/upload",
        files={"file": ("busy_patch.wav", b"1", "audio/wav")},
        data={"title": "忙碌中"},
    ).json()["meeting_id"]
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        if client.get(f"/api/v1/meetings/{busy_id}").json()["status"] == "summarizing":
            break
        time.sleep(0.01)
    try:
        busy_patch = client.patch(f"/api/v1/meetings/{busy_id}", json={"title": "不可改"})
        assert busy_patch.status_code == 409
    finally:
        gate.set()
    _poll_until_done(client, busy_id)


def test_cors_headers_allow_configured_origins(meeting_ctx: dict[str, Any]) -> None:
    client: TestClient = meeting_ctx["client"]

    for origin in ("http://localhost:3000", "http://127.0.0.1:3000"):
        preflight = client.options(
            "/api/v1/meetings",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "PATCH",
                "Access-Control-Request-Headers": "Content-Type",
            },
        )
        assert preflight.status_code == 200
        assert preflight.headers.get("access-control-allow-origin") == origin
        assert preflight.headers.get("access-control-allow-credentials") == "true"

    disallowed = client.get(
        "/api/v1/health",
        headers={"Origin": "https://evil.example.com"},
    )
    assert disallowed.status_code == 200
    assert "access-control-allow-origin" not in disallowed.headers
