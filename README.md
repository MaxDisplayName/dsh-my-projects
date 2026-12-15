# 我的项目 · dsh-my-projects

![version](https://img.shields.io/badge/version-1.1.0-3b6df0)
![license](https://img.shields.io/badge/license-MIT-2f9e6b)
![DSH](https://img.shields.io/badge/DSH-plugin-6b7280)

把散落在本机的项目收进一个面板：自动识别技术栈与版本，联动 Obsidian 笔记，用内置 AI 拆任务，并把任务交给任何会读 `AGENTS.md` 的编程 Agent。

<p align="center">
  <img src="https://raw.githubusercontent.com/MaxDisplayName/dsh-my-projects/main/docs/screenshots/01-overview.png" alt="项目概览">
</p>

## 功能

### 项目一览

扫描你选定的项目根目录，读取 `package.json`、`requirements.txt`、`pyproject.toml`、`Cargo.toml`、`go.mod`、`pom.xml`、`docker-compose.yml` 等清单，得出技术栈、版本、语言分布、代码规模、Git 状态与最近活动时间。嵌套的 `apps/web`、`frontend`、`backend` 也会被识别。

### 知识库联动

自动检测本机 Obsidian 库，按笔记 frontmatter 的 `source-code` 字段或文件夹同名关联项目。面板列出每个项目的笔记与文档分类覆盖；点笔记标题或「Obsidian」按钮直接打开对应笔记或整个库。

### 任务看板

任务存放在项目内的 `docs/plan/tasks.json`，带状态、前置依赖、验收标准和进展备注。看板按依赖分层绘制卡片与连线，点卡片看详情并直接开始、完成、阻塞；也可以切回列表。概览页同步显示进度条。

### 内置 AI 助手

右侧抽屉对话，能读当前项目的 README、目录和依赖，按描述产出需求文档、拆任务、建项目。思考过程边生成边展开，工具调用显示为卡片，正文流式渲染 Markdown；可切换 DSH 已注册的模型，底部显示本次会话的 token 用量，按单价估算费用。

### 给 Agent 的任务协议

生成任务规划时同步写入项目：

- `AGENTS.md` 里一段受控协议，Codex、Claude、DSH 都会读
- `docs/plan/AGENTS-PROTOCOL.md` 详细说明
- `scripts/plan.mjs` 命令行：`next`、`start`、`done --note`、`block`、`add`、`progress`、`show`

面板与命令行对 `tasks.json` 的修改走短文件锁；外部 Agent 改完后，面板 5 秒内自动刷新。

DSH 会话里还注册了 6 个工具与 3 个 skill：`my-projects` 负责执行任务，`my-projects-init` 负责初始化项目，`my-projects-plan` 负责任务规划。

| 工具 | 用途 |
| --- | --- |
| `my_projects_list` | 列项目、状态、技术栈、任务进度 |
| `my_projects_show` | 看单个项目的路径、文档、任务 |
| `my_projects_next_task` | 取下一个可开始任务 |
| `my_projects_update_task` | 更新状态并写进展备注 |
| `my_projects_create` | 新建规范项目 |
| `my_projects_plan` | 写入任务规划与协议文件 |

### 外部 Agent 也来建项目、写规划

工具栏「设置」里可以一键把 `my-projects-init`、`my-projects-plan` 安装到 Claude Code 与 Codex 的全局技能目录。外部 Agent 按技能调用插件自带的命令行：

```bash
node "$HOME/.dsh/my-projects/agent-kit/cli.mjs" init --name "新项目" --summary "一句话说明" --stack "Vue 3, TypeScript"
node "$HOME/.dsh/my-projects/agent-kit/cli.mjs" plan --dir "项目目录" --file plan-draft.json
```

命令行复用面板同一套骨架、规划校验与文件锁，只允许操作插件管理的项目；已有规划默认拒绝覆盖，要重排必须加 `--replace`。写完回到面板刷新即可看到项目与任务看板。

### 新建项目

填名称、简介、技术栈，一次性生成 `README.md`、`CHANGELOG.md`、`.gitignore`、八类文档骨架（需求、架构、决策、迭代、日志、测试、部署、复盘），并在知识库建立项目笔记。

## 截图

**AI 助手提问与 README 预览**

<img src="https://raw.githubusercontent.com/MaxDisplayName/dsh-my-projects/main/docs/screenshots/02-assistant-readme.png" alt="AI 助手与 README">

**任务看板**

<img src="https://raw.githubusercontent.com/MaxDisplayName/dsh-my-projects/main/docs/screenshots/03-task-board.png" alt="任务看板">

**任务列表与验收标准**

<img src="https://raw.githubusercontent.com/MaxDisplayName/dsh-my-projects/main/docs/screenshots/04-task-list.png" alt="任务列表">

## 安装

在 DSH 插件页搜索 `dsh-my-projects` 安装，或：

```bash
npm install -g dsh-my-projects
dsh plugin --profile desktop add dsh-my-projects
```

从本地目录安装：

```bash
dsh plugin --profile desktop add "C:\path\to\my-projects"
```

首次打开面板会让你选项目根目录；Obsidian 库会自动列出，点一下就能连接。根目录之外的项目可以单独添加文件夹。

## 快速开始

1. 左侧栏点「我的项目」。
2. 选一个项目查看概览：技术栈、语言分布、文档覆盖、知识库笔记。
3. 切到「任务」，点「让 AI 拆任务」生成规划，或自己写 `docs/plan/tasks.json`。
4. 点「AI 助手」描述要做的功能，它在写入前会先说明方案。
5. 把项目交给 Codex / Claude / DSH，它们从 `AGENTS.md` 接手。

## 外部 Agent 怎么接

在项目根目录执行：

```bash
node scripts/plan.mjs next --json    # 下一个可开始任务
node scripts/plan.mjs start T2       # 标记开始
node scripts/plan.mjs done T2 --note "改了什么、验证结果"
node scripts/plan.mjs progress       # 总进度
```

`done` 会检查前置任务是否全部完成，备注会追加到 `docs/plan/progress.md`。详细约束见项目的 `docs/plan/AGENTS-PROTOCOL.md`。

## 工作方式

```text
┌────────────┐   读取/写入    ┌──────────────────────┐
│ DSH 面板   │ ◄───────────► │ docs/plan/tasks.json │
└────────────┘                └──────────────────────┘
       ▲                                ▲
       │ 5s 轮询 mtime                   │ 命令 / 工具
       │                                │
┌────────────┐                ┌──────────────────────┐
│ Obsidian   │                │ 外部编程 Agent       │
│ 知识库     │                │ AGENTS.md + plan.mjs │
└────────────┘                └──────────────────────┘
```

面板的 Host 侧只监听本机回环地址；项目文件、任务与对话都在本地。

```text
index.js            Host：扫描、HTTP 接口、对话流、目录设置、工具注册
lib/detect.js       项目识别
lib/vault.js        Obsidian 笔记索引与匹配
lib/scaffold.js     新建项目与文档骨架
lib/plan.js         任务模型、协议文件、项目内 plan.mjs
lib/tools.js        my_projects_* 工具
lib/skill.js        my-projects skill
lib/chat.js         内置助手的动作循环
client.js           面板、任务看板、README 预览、对话抽屉
vendor/             marked、DOMPurify 及许可证
assets/skills/      skill 正文
```

## 数据与隐私

- 插件只在本地读写你选定的项目目录与知识库，不上传项目文件。
- 对话内容发送给当前配置的模型服务，与 DSH 主对话一致。
- 对话记录保存在本机 DSH 数据目录，不随项目提交。
- 内置助手默认不读 `.env`、`.git/config`、`.npmrc`、密钥与证书文件。
- 安装与卸载都不会修改或删除你的项目文件。

## 已知限制

- 「打开文件夹」仅 Windows 可用；打开 Obsidian 依赖系统已注册 `obsidian://` 协议。
- 项目内命令行需要系统装有 Node；外部 Agent 必须能读 `AGENTS.md` 并有 shell。
- 费用按单价估算，缓存与推理 token 的计费方式取决于服务商，以账单为准。
- 面板与命令行同时改任务时用短锁互斥，极端冲突会提示稍后重试。

## 开发

```bash
node scripts/check-package.mjs   # 检查个人路径、缺失文件与体积
npm pack --dry-run               # 查看实际发布内容
```

项目内的 `scripts/plan.mjs` 需要系统装有 Node.js。

## 许可证

MIT。内置第三方组件的许可证见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
