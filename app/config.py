"""Application configuration and constants."""

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", override=False)

_DEFAULT_CORS_ORIGINS = ["http://localhost:3000", "http://127.0.0.1:3000"]
_cors_origins_env = os.getenv("CORS_ORIGINS", "")
CORS_ORIGINS: list[str] = (
    [origin.strip() for origin in _cors_origins_env.split(",") if origin.strip()]
    if _cors_origins_env.strip()
    else list(_DEFAULT_CORS_ORIGINS)
)

DOWNLOAD_DIR = BASE_DIR / "downloads"
OUTPUT_DIR = BASE_DIR / "outputs"
MEETINGS_DIR = OUTPUT_DIR / "meetings"
MEETING_PROMPT_PATH = BASE_DIR / "app" / "prompts" / "meeting_summary.md"

MEETING_LLM_BASE_URL = os.getenv("MEETING_LLM_BASE_URL") or "https://api.openai.com/v1"
MEETING_LLM_API_KEY = os.getenv("MEETING_LLM_API_KEY", "")
MEETING_LLM_MODEL = os.getenv("MEETING_LLM_MODEL") or "gpt-6.1-terra"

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
