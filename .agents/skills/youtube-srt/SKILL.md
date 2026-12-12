---
name: youtube-srt
description: Generate a single-language .srt subtitle file from a YouTube URL via the local FastAPI API (/api/v1/jobs/youtube/srt), then proofread cues (remove oral fillers, convert numbers to Arabic numerals, fix proper nouns) while preserving every timestamp. Use whenever the user shares a YouTube URL and asks for an SRT subtitle file or timed subtitles.
---

# YouTube to Cleaned SRT Workflow

When the user shares a YouTube URL and asks to generate an `.srt` subtitle file:

1. **Verify server & fetch video metadata**:
   - Check `curl -sf http://127.0.0.1:8000/api/v1/health`. If unreachable, start `.venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000` as a daemon.
   - Call `POST http://127.0.0.1:8000/api/v1/youtube/info` with `{"url":"<YOUTUBE_URL>"}` to get title, duration, and spoken language.

2. **Confirm language (single-language only)**:
   - Use the language the user specified (`zh`, `en`, `ja`, `ko`). If unspecified, infer from video metadata or ask with `ask_question`.
   - Use `max_chars=20`, `vad_max_chunk_s=5.0` when the user wants short YouTube-style cues; otherwise use defaults (`max_chars=42`, `vad_max_chunk_s=8.0`).

3. **Generate the raw `.srt` via REST API** (`model="2b"`, single language, no translation):
   ```bash
   curl -s -X POST http://127.0.0.1:8000/api/v1/jobs/youtube/srt \
     -H "Content-Type: application/json" \
     -d '{"url":"<YOUTUBE_URL>","language":"<LANG>","model":"2b","traditional_chinese":true,"vad_merge_gap_s":0.35,"vad_max_chunk_s":8.0,"max_chars":42}'

   # Poll until status == "completed" or "failed"
   curl -s http://127.0.0.1:8000/api/v1/jobs/<JOB_ID>
   ```
   - Confirm `status == "completed"` and locate `srt_path` under `/Users/ekman/Sites/transcribe-2.0/outputs/`.

4. **Proofread cues and save `<stem>.cleaned.srt`** (preserving every cue index and `HH:MM:SS,mmm --> HH:MM:SS,mmm` timestamp verbatim):
   - Remove redundant oral fillers (`呃、嗯、哎、欸、啊、哦、喔、啦、嘛`) and accidental stutters (`我我`, `這個這個`).
   - Convert spoken Chinese numbers and percentages to Arabic numerals (`六萬點 → 6萬點`, `十percent / 三趴 → 10% / 3%`, `十二月三號 → 12月3號`, `S&P五百 → S&P 500`).
   - Correct homophones and proper nouns from context while keeping the speaker's meaning intact.
   - For long videos (>150 cues), process in batches (e.g. 80–120 cues per batch) and verify before finishing that `<stem>.cleaned.srt` has the exact same cue count and identical timestamp lines as `<stem>.srt`.

5. **Report concisely** with clickable `file:///` links to both `<stem>.srt` (raw) and `<stem>.cleaned.srt` (proofread), along with cue count and inference time.
