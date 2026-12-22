---
name: classroom
description: Find SJTU classroom recordings and read or save transcripts.
---

Run the bundled script through Bash. Resolve `scripts/run.cjs` relative to this SKILL.md:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> '<JSON arguments>'
```

Read `help` for operation names and JSON schemas. Each call prints JSON and exits nonzero on failure. Credentials are read by the module; never print them.

Find the class with `list_classroom_courses`, then get recording IDs from `list_classroom_videos`. Courses marked `audited: true` are audited (旁听) classes; pass `audited: true` for their recordings and transcripts, and include the recording’s `portal` object when reading a transcript. The script automatically renews an expired video session using the saved Canvas token. If authentication still fails, ask the user to sign in on the Classroom Video page.

Use `read_classroom_transcript` for the relevant time range. Pass `nextOffset` as `offset` with the same range, or use `nextStartSeconds` to move forward. `available=false` means no transcript. Empty text with `available=true` means no matching passages. When citing it, include the course, recording, and time.

Use `download_classroom_transcripts` when asked to save full transcripts. Pass an absolute local destination. Existing files are preserved.

For long text, write the JSON arguments to a UTF-8 file and pass `-` to read stdin (avoids command-line length limits):

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
