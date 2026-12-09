"""Service for downloading YouTube audio and normalizing uploaded media to 16kHz mono WAV."""

import re
import shutil
import subprocess
import sys
from pathlib import Path

from app.config import DOWNLOAD_DIR


def _resolve_yt_dlp() -> str:
    """Resolve yt-dlp executable, preferring the active venv before PATH."""
    venv_bin = Path(sys.executable).resolve().parent / "yt-dlp"
    if venv_bin.exists():
        return str(venv_bin)
    return shutil.which("yt-dlp") or "yt-dlp"


def sanitize_filename(name: str) -> str:
    """Sanitize a string for safe filesystem usage."""
    cleaned = re.sub(r'[\\/:*?"<>|]+', "_", name).strip()
    return cleaned[:120] or "audio"


class DownloadService:
    """Handles yt-dlp metadata/audio extraction and ffmpeg audio normalization."""

    def __init__(self, download_dir: Path = DOWNLOAD_DIR) -> None:
        self.download_dir = download_dir
        self.download_dir.mkdir(parents=True, exist_ok=True)

    def fetch_youtube_info(self, url: str) -> dict[str, str | None]:
        """Fetch YouTube video ID, title, duration string, and language without downloading."""
        cmd = [
            _resolve_yt_dlp(),
            "--no-playlist",
            "--print",
            "%(id)s\t%(title)s\t%(duration_string)s\t%(language)s",
            url,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, check=True)
        line = res.stdout.strip().splitlines()[-1]
        parts = line.split("\t")
        video_id = parts[0] if len(parts) > 0 else ""
        title = parts[1] if len(parts) > 1 else "audio"
        duration = parts[2] if len(parts) > 2 and parts[2] != "NA" else None
        language = parts[3] if len(parts) > 3 and parts[3] != "NA" else None
        return {
            "video_id": video_id,
            "title": title,
            "duration": duration,
            "language": language,
        }

    def download_youtube_audio(self, url: str) -> tuple[Path, str]:
        """Download YouTube audio as 16kHz mono WAV, reusing cached file if present."""
        info = self.fetch_youtube_info(url)
        video_id = info["video_id"] or "yt"
        title = info["title"] or "audio"
        safe_title = sanitize_filename(title)
        wav_path = self.download_dir / f"{video_id}_{safe_title}.wav"

        if wav_path.exists():
            return wav_path, title

        cmd = [
            _resolve_yt_dlp(),
            "--no-playlist",
            "-x",
            "--audio-format",
            "wav",
            "--postprocessor-args",
            "ffmpeg:-ar 16000 -ac 1",
            "-o",
            str(self.download_dir / f"{video_id}_{safe_title}.%(ext)s"),
            url,
        ]
        subprocess.run(cmd, check=True)
        return wav_path, title

    def normalize_to_wav(self, input_path: Path, output_wav_path: Path) -> Path:
        """Convert any audio/video file to 16kHz mono WAV using ffmpeg."""
        cmd = [
            "ffmpeg",
            "-y",
            "-i",
            str(input_path),
            "-ar",
            "16000",
            "-ac",
            "1",
            str(output_wav_path),
        ]
        subprocess.run(cmd, capture_output=True, check=True)
        return output_wav_path
