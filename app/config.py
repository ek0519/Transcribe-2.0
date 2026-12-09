"""Application configuration and constants."""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DOWNLOAD_DIR = BASE_DIR / "downloads"
OUTPUT_DIR = BASE_DIR / "outputs"

MODEL_ALIASES: dict[str, str] = {
    "2b": "mlx-community/cohere-transcribe-2.0-bf16",
    "nano": "mlx-community/cohere-transcribe-2.0-nano-bf16",
    "2b-8bit": "mlx-community/cohere-transcribe-2.0-8bit",
    "nano-8bit": "mlx-community/cohere-transcribe-2.0-nano-8bit",
}

DEFAULT_MODEL = "2b"
DEFAULT_LANGUAGE = "zh"
DEFAULT_TRANSLATE_MODEL = "pfnet/plamo-3-translate-0.8b-MLX-4bit"
