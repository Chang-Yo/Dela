---
name: curriculum
description: Read SJTU personal timetables by date, term or week (个人课表、历史课表、周课表) and current or historical exam schedules (考试安排).
---

Run the bundled script through Bash. Resolve `scripts/run.cjs` relative to this SKILL.md:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> '<JSON arguments>'
```

Read `help` for operation names and JSON schemas. Each call prints JSON and exits nonzero on failure. Credentials are read by the module; never print them.

Use `query_schedule` for classes and the todo skill’s `query_todos` for personal schedules and assignment deadlines. For exact dates, sync missing terms on the Timetable page first.

Use `online_schedule` for live i.sjtu.edu.cn undergraduate timetable rows without syncing. Omit semester for the current term or pass `{"semester":"2025-2026-2"}` (1 fall, 2 spring, 3 summer). Add `week` (teaching week number) to get official dates for that week. Weekdays start at Monday = 1. Practice entries can span several weeks. Check their week ranges before assigning dates. Rows can repeat a course. Do not sum row credits or infer no enrollment from an empty timetable.

Use `exam_schedule` for published exams, optionally with the same semester format. Follow nextPage with page. Quote the official time and location, including any missing fields. An empty list only means no matching arrangements were returned.

Use jcourse for campus-wide offerings and syllabi. Use academics only when the user asks about their grades, degree progress or program plans.

For long text, write the JSON arguments to a UTF-8 file and pass `-` to read stdin (avoids command-line length limits):

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
