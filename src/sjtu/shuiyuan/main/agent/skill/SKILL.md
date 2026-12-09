---
name: shuiyuan
description: Search, read, and export SJTU Shuiyuan forum topics.
---

Use `search_shuiyuan_topics` or `list_shuiyuan_topics` to find a topic. Use `read_shuiyuan_topic` for the first batch of posts and pass `continuation.nextPostIds` to `read_shuiyuan_posts` for more.

Use `link_shuiyuan_topic` to export visible posts and assets to a project. `dela read_resource` accepts the exported local `ref` or the live `onlineRef`.
