---
name: mail
description: Search mail, read messages and attachments, and prepare drafts.
---

Resolve `scripts/run.cjs` relative to this SKILL.md and run it with Bash:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> '<JSON arguments>'
```

Read `help` for operation names and JSON schemas. Results are JSON; failures use stderr and a nonzero exit code.

Use `list_mail_folders` for folder IDs and `search_mail` for cached subjects and previews. Read a message with the `read_resource` tool, passing `{"ref":{"type":"mail","id":123}}`.

Pass the attachment reference to `read_document` to read it or to `copy_file_to_project` to keep a local copy. Use `prepare_email` to create a draft the user can review and send.

Attachment references are resolved when the user opens the draft. For a local file, use `{"type":"workspace","id":"/absolute/path"}`.

For long text, write the JSON arguments to a UTF-8 file and pass `-` to read stdin (avoids command-line length limits):

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
