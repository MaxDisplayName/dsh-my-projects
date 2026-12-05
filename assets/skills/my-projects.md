# 我的项目 · 开发任务协议

当用户让你在「我的项目」面板管理的某个项目里开发、修 bug、补功能或推进进度时，用这套流程。项目由面板登记，任务和进度都在项目自己的文件里。

## 先读现状

1. `my_projects_list` 找到项目文件夹名；不确定名字时用 `query` 过滤。
2. `my_projects_show` 看路径、技术栈、文档和任务进度。
3. `my_projects_next_task` 取下一个可开始任务（待办且前置依赖已完成）。

不要凭记忆猜项目路径或任务 ID。

## 推进一个任务

1. 读任务描述与 `acceptance`，再看项目里的 `docs/`、`AGENTS.md`、`README.md`。
2. `my_projects_update_task` 把任务置为 `doing`。
3. 按项目现有约定实现；只改这个任务范围内的文件。
4. 自检：满足验收标准，跑项目已有的测试或构建命令。
5. `my_projects_update_task` 置为 `done`，`note` 写清改了什么、怎么验证的。前置任务没完成时不要强行 done。
6. 卡住就置为 `blocked`，note 写清卡点，不要空转。

一次只推进一个任务。任务粒度不对（太大、太碎、依赖写错）时先和用户确认，再调整规划。

## 新项目

1. 和用户确认名称、目标、技术栈；不要替用户拍板技术选型。
2. `my_projects_create` 建骨架：README、CHANGELOG、八类文档、知识库笔记。
3. 用 `my_projects_plan` 拆任务：每个任务职责单一、有前置依赖、有可验证的验收标准。按「能独立验证」的粒度拆，不要把整个模块塞进一个任务。
4. 再按上面的「推进一个任务」开始。

## 已有项目补规划

先 `my_projects_show` 和读 README，再 `my_projects_plan`。已有文档不要覆盖；规划只写 `docs/plan/` 与 `AGENTS.md` 的受控段落。

## 也可以走命令行

每个有规划的项目都带 `scripts/plan.mjs`，在项目根目录执行：

```bash
node scripts/plan.mjs next --json
node scripts/plan.mjs start T2
node scripts/plan.mjs done T2 --note "改了什么、验证结果"
node scripts/plan.mjs progress
```

优先用工具（会同时维护备注和进度文件）；没有工具时再用命令行，不要手写 `tasks.json`。

## 边界

- 面板不执行删除，也不改业务代码之外的东西；你改代码仍然走自己的常规流程。
- 任务状态改动会立刻落盘。用户刷新面板后才能看到，不会实时推送。
