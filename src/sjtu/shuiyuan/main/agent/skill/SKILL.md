---
name: shuiyuan
description: Search, read, and export SJTU Shuiyuan forum topics.
---

Run the bundled script through Bash. Resolve `scripts/run.cjs` relative to this SKILL.md:

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" help
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> '<JSON arguments>'
```

Read `help` for operation names and JSON schemas. Each call prints JSON and exits nonzero on failure. Credentials are read by the module; never print them.

Use `search_shuiyuan_topics` or `list_shuiyuan_topics` to find a topic. Use `read_shuiyuan_topic` for the first batch of posts and pass `continuation.nextPostIds` to `read_shuiyuan_posts` for more.

Use `link_shuiyuan_topic` with an existing absolute local `directory` to export visible posts and assets. Read the exported Markdown with the standard file tools. Existing files are preserved.

For long text, write the JSON arguments to a UTF-8 file and pass `-` to read stdin (avoids command-line length limits):

```bash
ELECTRON_RUN_AS_NODE=1 "$DELA_EXECUTABLE" "/absolute/skill/path/scripts/run.cjs" <operation> - < "/absolute/arguments.json"
```
