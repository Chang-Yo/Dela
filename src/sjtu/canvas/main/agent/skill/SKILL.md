---
name: canvas
description: Find Canvas courses, materials, and assignments.
---

If the cache is missing, run `refresh_canvas_courses` for the course list and `refresh_canvas_course` for the relevant course. Use `search_canvas_sources` to search cached titles.

Pass a returned `ref` to `dela read_resource` for content or to `read_document` for supported binary files. Use `link_canvas_source` to export material to a project.

Use `query_assignments` for deadlines and `refresh_todos` to sync them. Synced deadlines already appear on the task calendar.
