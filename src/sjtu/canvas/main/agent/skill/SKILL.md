---
name: canvas
description: Canvas 课程平台：课程与资料检索、作业要求阅读、把课件与资料关联进项目
---

# Canvas 课程资料

课程文件、实验要求、公告等教学资料在 Canvas。查资料、读课件时用本 Skill。

## 命令（Bash 内 dela）

- `dela get_canvas_status '{}'`：连接状态
- `dela list_canvas_courses '{}'`：已缓存课程列表
- `dela search_canvas_sources '{"query":"实验"}'`：按标题搜课程资料
- `dela query_assignments '{}'`：作业截止时间与提交状态（按课程、时间范围过滤；同步走 `refresh_todos`）
- `dela refresh_canvas_courses` / `dela refresh_canvas_course`：同步课程（先同步后搜索）
- `dela read_resource '{"ref":{"type":"canvas","id":"canvas-file:123"}}'`：读资料页面正文；文件正文用 read_document 工具读取
- `dela link_canvas_source`：把课件复制到本地项目，页面导出为 Markdown
- `dela copy_file_to_project`：把资料复制为项目文件，长期使用

## 指引

- 只匹配缓存标题；先确认状态已连接、课程已同步
- 实验报告、大作业的要求文档读完后，把要点整理进项目笔记，课件用 link_canvas_source 复制到项目
- 作业同步进 TODO，截止时间用 query_assignments 查，并已显示在 TODO 月历上，无需另建日程
- 作业描述是 HTML，查询结果不含正文；正文经 read_resource 读取作业资料
- 通用：`dela help` 查看全部命令与参数；不确定就先 help，不要猜测
