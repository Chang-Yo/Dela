---
name: todo
description: Manage personal tasks and read schedules and synced items.
---

Resolve `scripts/run.cjs` relative to this SKILL.md and run it with Bash:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> '<JSON arguments>'
```

Read `help` for operation names and JSON schemas. Results are JSON; failures use stderr and a nonzero exit code.

Use `query_todos` for tasks and calendar entries, and the curriculum skill’s `query_schedule` for classes. For a day overview, query both.

Use `save_todo` and `remove_todo` for personal items. Synced items are managed at their source. Refresh synced items with their source skill (for example, Canvas `refresh_assignments`).

Choose `due` for deadlines, `span` for times within one day, or `allDay` for one or more full days.

For long text, write the JSON arguments to a UTF-8 file and pass `-` to read stdin (avoids command-line length limits):

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
