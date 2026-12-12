"""Application configuration and constants."""

from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DOWNLOAD_DIR = BASE_DIR / "downloads"
OUTPUT_DIR = BASE_DIR / "outputs"

MODEL_ALIASES: dict[str, str] = {
    "2b": "mlx-community/cohere-transcribe-2.0-bf16",
    "nano": "mlx-community/cohere-transcribe-2.0-nano-bf16",
}

DEFAULT_MODEL = "2b"
DEFAULT_LANGUAGE = "zh"

TRANSLATE_MODEL_ALIASES: dict[str, str] = {
    "0.8b": "pfnet/plamo-3-translate-0.8b-MLX-4bit",
    "2b": "pfnet/plamo-3-translate-2b-MLX-4bit",
    "8b": "pfnet/plamo-3-translate-8b-MLX-4bit",
}
DEFAULT_TRANSLATE_MODEL_ALIAS = "0.8b"
DEFAULT_TRANSLATE_MODEL = TRANSLATE_MODEL_ALIASES[DEFAULT_TRANSLATE_MODEL_ALIAS]
