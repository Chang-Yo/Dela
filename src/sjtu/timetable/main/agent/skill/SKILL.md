---
name: curriculum
description: Read the synced SJTU course timetable.
---

Run the bundled script through Bash. Resolve `scripts/run.cjs` relative to this SKILL.md:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> '<JSON arguments>'
```

Read `help` for operation names and JSON schemas. Each call prints JSON and exits nonzero on failure. Credentials are read by the module; never print them.

Use `query_schedule` for classes and the todo skill’s `query_todos` for personal schedules and assignment deadlines. If the term is missing from the cache, ask the user to sync it on the Timetable page.

For long text, write the JSON arguments to a UTF-8 file and pass `-` to read stdin (avoids command-line length limits):

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
