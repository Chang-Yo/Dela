---
name: canvas
description: Find and sync Canvas courses, materials, and assignment deadlines.
---

Run the bundled script with Dela's Node runtime. Resolve the script path relative to this SKILL.md, even when the current directory is a project.

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "<skill-directory>/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "<skill-directory>/scripts/run.cjs" list_canvas_courses '{"query":""}'
```

`help` returns the operations, descriptions, and JSON parameter schemas. Pass one JSON object as the second argument. Results are JSON on stdout; errors go to stderr with a nonzero exit code.

The script reads the Canvas credential saved in Dela Settings and shares the desktop's cached data. If authentication is missing or expired, ask the user to reconnect Canvas in Settings.

If the cache is missing, run `refresh_canvas_courses` and then `refresh_canvas_course` for the relevant course. Use `search_canvas_sources` to search cached titles and `query_assignments` for cached deadlines. Use `refresh_assignments` to synchronize assignment deadlines and submission states.

Use the search result's `ref` with `await tools.read_resource({ ref })` inside `run_code` for pages and images. Pass selected images to `image(item.dataUrl)`. For PDF and Office files, `read_document` (if enabled) uploads the file to MinerU. Use `link_canvas_source` to export material to an existing absolute local `directory`, preserving existing files. It returns the exported path.

For long text, write the JSON arguments to a UTF-8 file and pass `-` to read stdin (avoids command-line length limits):

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
