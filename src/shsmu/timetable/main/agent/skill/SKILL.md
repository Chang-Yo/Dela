---
name: shsmu-curriculum
description: 交医课表：查询从交医教学信息系统同步的课程安排
---

# 交医课表

课表读取本地缓存（由用户在交医课表页面同步，agent 不联网），只含上海交通大学医学院的课程。

## 命令（Bash 内 dela）

- `dela query_shsmu_schedule`：按日期范围查课程（只读本地缓存）

## 指引

- 必须先问清或推断日期范围，再用 `startDate`/`endDate`（YYYY-MM-DD，上海时区）查询，不要臆造日期
- 交医课表按学年 + 学期组织：秋季 `semester=1`，春季 `semester=2`，学年形如 `2026-2027`
- `coverage.warnings` 提示学期尚未同步时，让用户到交医课表页面点同步，不要编造课程
- 课程详情里的时间、教师、地点可能缺失（教务系统本身不提供），缺失时直说“未提供”
- 考试安排、成绩与个人待办不在课表里：用 todo 的 `save_todo` 记录，`query_todos` 查询
- 通用：`dela help` 查看全部命令与参数；不确定就先 help，不要猜测
