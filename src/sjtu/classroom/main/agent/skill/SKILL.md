---
name: classroom
description: Find SJTU classroom recordings and read or save transcripts.
---

Find the class with `list_classroom_courses`, then get recording IDs from `list_classroom_videos`. If authentication fails, ask the user to sign in on the Classroom Video page.

Use `read_classroom_transcript` for the relevant time range. Pass `nextOffset` as `offset` with the same range, or use `nextStartSeconds` to move forward. `available=false` means no transcript. Empty text with `available=true` means no matching passages. When citing it, include the course, recording, and time.

Use `download_classroom_transcripts` when asked to save full transcripts. Pass an absolute local destination. Existing files are preserved.
