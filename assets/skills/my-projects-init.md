# 我的项目 · 初始化新项目

当用户要在「我的项目」里新建一个项目时用这个技能。它创建标准项目骨架：`README.md`、`CHANGELOG.md`、`.gitignore`、`docs/` 下八类文档，并在配置了 Obsidian 知识库时建一条项目笔记。任务规划由 `my-projects-plan` 技能负责，这里不写任务。

## 先向用户确认

动手前问清四件事，不要替用户决定技术栈：

- 项目名称
- 一句话目标或简介
- 技术栈（可留空）
- 分类（可留空，例如「全栈应用」）

## 执行

在 DSH 里如果 `my_projects_create` 工具可用，优先用它，字段含义相同。

外部 Agent 使用命令行。命令行在 DSH 数据目录的 `agent-kit` 下：

- macOS / Linux / Git Bash：`node "$HOME/.dsh/my-projects/agent-kit/cli.mjs"`
- Windows PowerShell：`node "$HOME\.dsh\my-projects\agent-kit\cli.mjs"`（`$HOME` 即 `%USERPROFILE%`）

```bash
node "$HOME/.dsh/my-projects/agent-kit/cli.mjs" init \
  --name "项目名" \
  --summary "一句话说明这个项目解决什么问题" \
  --stack "Vue 3, TypeScript" \
  --category "全栈应用"
```

加 `--no-vault-note` 可以不建知识库笔记。加 `--json` 输出机器可读结果。

## 规则

- 项目只建在插件设置的项目根目录下。命令提示未设置根目录时，让用户打开 DSH「我的项目 → 设置」先选择根目录。
- 目标目录已存在（包括空目录）时命令行会拒绝，不会覆盖任何文件。换一个名称，或让用户自己决定怎么处理旧目录；不要删除旧目录。
- 不要手写 README、CHANGELOG 或 docs 模板，也不要手工创建知识库笔记。成功结果以命令输出为准。
- 知识库目录不存在时命令会报错；让用户在设置里修正知识库目录，或先加 `--no-vault-note` 只建项目。
- 完成后告诉用户新建的目录、文件数量、是否写了知识库笔记；项目会自动出现在「我的项目」面板里。
- 用户还要拆任务时，接着按 `my-projects-plan` 技能执行。
