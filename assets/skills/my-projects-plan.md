# 我的项目 · 任务规划

当用户要为「我的项目」管理的项目生成或重排任务规划时用这个技能。输出写到项目自己的 `docs/plan/tasks.json`、`docs/plan/AGENTS-PROTOCOL.md`、`scripts/plan.mjs` 和 `AGENTS.md` 的受控段落，面板看板直接读取这些文件。

## 先读现状

- 读项目的 `README.md`、`docs/`（尤其需求、架构、迭代计划）和已有任务。
- 项目必须归插件管理：位于设置的项目根目录的直接子文件夹，或在「单独添加的项目文件夹」里。不在范围内时，让用户打开 DSH「我的项目 → 设置」把这个项目加进去，再回来规划。
- 已有规划时不要直接重排。命令行默认会拒绝；只有用户明确同意后才加 `--replace`，它会用新任务替换旧任务并把状态重置为待办（`progress.md` 历史保留）。

## 拆任务

每个任务是一条能独立验证的改动，不要把整个模块塞进一个任务。

- `id`：`T1`、`T2`…，唯一
- `title`：一句话说明做什么
- `description`：背景、范围、边界
- `deps`：前置任务 ID 数组，必须存在且不能成环
- `priority`：`P0` / `P1` / `P2`
- `acceptance`：至少一条可验证的验收标准（能跑什么命令、看到什么结果）
- `status`：新规划一律 `todo`，命令行会强制设置

## 写规划

在 DSH 里如果 `my_projects_plan` 工具可用，优先用它。

外部 Agent 使用命令行（路径与 init 相同）：

```bash
node "$HOME/.dsh/my-projects/agent-kit/cli.mjs" plan --dir "项目目录" --file "规划草稿.json"
```

`--dir` 省略时使用当前目录。`--file -` 从标准输入读 JSON。规划草稿先写到临时目录（不要写进项目），结构如下：

```json
{
  "tasks": [
    {
      "id": "T1",
      "title": "搭建项目骨架",
      "description": "创建入口文件和基础目录",
      "deps": [],
      "priority": "P0",
      "acceptance": ["npm run build 通过"]
    }
  ]
}
```

加 `--replace` 才会替换已有规划。加 `--json` 输出机器可读结果。

## 命令会拒绝的情况

id 重复、标题为空、`acceptance` 为空、依赖了不存在的任务、依赖成环、priority 不是 P0/P1/P2、JSON 不合法、项目不在插件管理范围内、已有规划但没有 `--replace`。按报错修正草稿后重试。

不要手写 `tasks.json`、`AGENTS.md` 或 `scripts/plan.mjs` 绕过校验。

## 完成后

告诉用户任务总数、ID 列表（`T1 …`）和下一步。面板刷新后就能看到任务看板；执行任务用 `my-projects` 技能，或按项目里的 `AGENTS.md` 使用 `scripts/plan.mjs`。
