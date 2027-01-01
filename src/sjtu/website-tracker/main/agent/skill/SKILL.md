---
name: website-tracker
description: Read tracked university website announcements, summaries, revisions, and cached notice bodies.
---

Run the bundled script through Bash. Resolve `scripts/run.cjs` relative to this SKILL.md:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> '<JSON arguments>'
```

Read `help` for operation names and JSON schemas. Each call prints JSON and exits nonzero on failure.

Workflow:

- Call `list_sites` first to see subscribed university websites, sync status, signal level, delivery mode, and counts.
- Call `query_notices` to search recent or archived notices (supports keyword, host, subscriptionId, onlyFocus, onlyNew, includeArchive).
- Call `read_notice` with an `originalUrl` from `query_notices` when the user asks for full details, attachments, key dates, or revision diffs.
- Call `list_topics` and `query_topic_matches` to inspect cross-site topic alerts and their public matched announcements.
- Always preserve the exact `originalUrl` and `publishedAt` returned by the script; never fabricate notice links or dates. If no websites are subscribed yet, ask the user to add one on the Website Tracker page.

For long arguments, pass `-` to read JSON from stdin:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
