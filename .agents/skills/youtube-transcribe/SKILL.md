---
name: youtube-transcribe
description: Download a YouTube video's audio via yt-dlp + ffmpeg and transcribe it locally using mlx-audio (Cohere Transcribe 2.0 BF16). Use whenever the user shares a YouTube URL and asks to download/transcribe it to text.
---

# YouTube to Text Workflow (`yt-dlp` + `mlx-audio`)

When the user pastes a YouTube URL (e.g., `youtube.com/watch?v=...` or `youtu.be/...`) and wants it transcribed:

1. Run the project's workflow script using the local virtual environment:
   ```bash
   /Users/ekman/Sites/transcribe-2.0/.venv/bin/python -m app.cli "<YOUTUBE_URL>" --model 2b --language zh
   ```
   - Use `--model nano` if the user wants faster transcription with the 450M Nano BF16 model.
   - Adjust `--language` (`zh`, `en`, `ja`, `ko`, etc.) based on the video language or user request.

2. Present the resulting transcript cleanly to the user and link to the generated `.txt` and `.json` files under `/Users/ekman/Sites/transcribe-2.0/outputs/`.
