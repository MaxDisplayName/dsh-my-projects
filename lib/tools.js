/**
 * Registry-ready tool definitions, shaped like `defineTool` output so the plugin
 * does not need to import @deepseek-ai/dsh-tools at runtime.
 */
function tool(options) {
  return {
    name: options.name,
    description: options.description,
    parameters: options.parameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args) {
      return options.execute(args)
    },
  }
}

const PROJECT_PARAM = {
  type: 'string',
  description: '项目文件夹名，例如 demo-app。',
}

function lineFor(project) {
  const stack = project.manualStack ?? project.stack.flatMap((group) => group.items.map((item) => item.name))
  const tasks = project.tasks === null ? '无任务规划' : `进度 ${project.tasks.summary.percent}%（${project.tasks.summary.done}/${project.tasks.summary.total}）`
  return [
    project.name,
    project.statusLabel ?? project.status,
    project.version === null ? null : `v${project.version}`,
    stack.slice(0, 5).join('/') || null,
    tasks,
  ]
    .filter((part) => part !== null && part !== '')
    .join(' | ')
}

export function createTools(api) {
  return [
    tool({
      name: 'my_projects_list',
      description:
        '列出「我的项目」面板里的项目，含状态、版本、主要技术栈和任务进度。用于先确认有哪些项目、哪个项目该推进。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: '按名称、简介或技术栈过滤，可省略。' },
          onlyActive: { type: 'boolean', description: '只看活跃项目。' },
          limit: { type: 'number', description: '最多返回多少个，默认 30，上限 60。' },
        },
      },
      async execute(args) {
        const data = await api.overview(false)
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''
        const limit = Math.max(1, Math.min(60, Number(args.limit) || 30))
        const rows = data.projects
          .filter((project) => (args.onlyActive === true ? project.status === 'active' : true))
          .filter((project) => {
            if (query === '') return true
            const haystack = [project.name, project.title, project.summary ?? '', project.category, ...project.tags].join(' ').toLowerCase()
            return haystack.includes(query)
          })
          .slice(0, limit)
          .map(lineFor)
        if (rows.length === 0) return '没有匹配的项目。'
        return [`共 ${data.counts.total} 个项目，显示 ${rows.length} 个：`, ...rows].join('\n')
      },
    }),

    tool({
      name: 'my_projects_show',
      description:
        '查看一个项目的完整状态：路径、简介、技术栈、文档目录、任务规划与进度。开始工作前先用它了解现状。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: { project: PROJECT_PARAM },
        required: ['project'],
      },
      async execute(args) {
        const project = await api.findProject(args.project)
        if (project === null) return `没有项目 ${args.project}。先用 my_projects_list 查名字。`
        const parts = [
          `项目：${project.title}（${project.name}）`,
          `路径：${project.path}`,
          `状态：${project.status} · 版本：${project.version ?? '未识别'} · 分类：${project.category}`,
          `简介：${project.summary ?? '无'}`,
        ]
        const stack = project.stack.map((group) => `${group.name}: ${group.items.map((item) => item.name).join('/')}`)
        if (stack.length > 0) parts.push(`技术栈：${stack.join('；')}`)
        parts.push(`文档：${project.docs.docsCount} 篇${project.docs.readme ? '，有 README' : '，无 README'}`)
        if (project.tasks === null) {
          parts.push('任务规划：还没有。用 my_projects_plan 生成。')
        } else {
          const summary = project.tasks.summary
          parts.push(
            `任务规划：${summary.total} 个任务，完成 ${summary.done}，进行中 ${summary.doing}，阻塞 ${summary.blocked}，进度 ${summary.percent}%`,
          )
          parts.push(
            project.tasks.tasks
              .map((task) => `- ${task.id} [${task.status}] ${task.title}${task.deps.length > 0 ? `（依赖 ${task.deps.join(',')}）` : ''}`)
              .join('\n'),
          )
        }
        return parts.join('\n')
      },
    }),

    tool({
      name: 'my_projects_next_task',
      description:
        '取一个项目里下一个可开始的任务：状态为待办且所有前置依赖都已完成。开始编码前调用它，然后按任务验收标准实现。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: { project: PROJECT_PARAM },
        required: ['project'],
      },
      async execute(args) {
        const task = await api.nextTask(args.project)
        if (task === null) return `项目 ${args.project} 没有可开始的任务（可能已全部完成、被依赖阻塞，或还没有任务规划）。`
        return JSON.stringify(task, null, 2)
      },
    }),

    tool({
      name: 'my_projects_update_task',
      description:
        '更新任务状态并追加一条进展备注。完成任务前先确认验收标准已满足；标记 done 时前置任务必须都已完成。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: PROJECT_PARAM,
          taskId: { type: 'string', description: '任务 ID，例如 T2。' },
          status: { type: 'string', enum: ['todo', 'doing', 'blocked', 'done'], description: '新状态。' },
          note: { type: 'string', description: '这次做了什么、怎么验证的，会写进任务备注和 progress.md。' },
        },
        required: ['project', 'taskId', 'status'],
      },
      async execute(args) {
        const result = await api.updateTask({ project: args.project, id: args.taskId, status: args.status, note: args.note })
        return `已更新 ${result.project} 的 ${args.taskId} 为 ${args.status}。当前进度 ${result.tasks.summary.percent}%（${result.tasks.summary.done}/${result.tasks.summary.total}）。`
      },
    }),

    tool({
      name: 'my_projects_create',
      description:
        '在项目根目录新建一个规范项目：生成 README、变更记录、八类文档骨架和知识库项目笔记。建完后用 my_projects_plan 补任务规划。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string', description: '项目名，同时作为文件夹名。' },
          summary: { type: 'string', description: '一句话简介。' },
          stack: { type: 'array', items: { type: 'string' }, description: '技术栈标签，例如 ["Vue 3", "FastAPI"]。' },
          category: { type: 'string', description: '分类，例如 全栈应用、AI 应用。' },
        },
        required: ['name'],
      },
      async execute(args) {
        const result = await api.createProject(args)
        return `已创建项目 ${result.created.slug}，路径 ${result.created.dir}。下一步可用 my_projects_plan 写入任务规划。`
      },
    }),

    tool({
      name: 'my_projects_plan',
      description:
        '写入或替换一个项目的任务规划，并生成 AGENTS.md 协议段、docs/plan/AGENTS-PROTOCOL.md 和 scripts/plan.mjs。任务要职责单一、写明前置依赖和可验证的验收标准。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          project: PROJECT_PARAM,
          tasks: {
            type: 'array',
            description: '任务列表，按依赖顺序排列。',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                id: { type: 'string', description: '任务 ID，例如 T1；省略则按顺序生成。' },
                title: { type: 'string', description: '简短标题。' },
                description: { type: 'string', description: '要做什么。' },
                deps: { type: 'array', items: { type: 'string' }, description: '前置任务 ID。' },
                priority: { type: 'string', enum: ['P0', 'P1', 'P2'], description: '优先级，默认 P1。' },
                acceptance: { type: 'array', items: { type: 'string' }, description: '可验证的验收标准。' },
              },
              required: ['title'],
            },
          },
        },
        required: ['project', 'tasks'],
      },
      async execute(args) {
        const result = await api.initPlan({ project: args.project, tasks: args.tasks })
        return `已写入 ${result.written.length} 个文件（${result.written.join('、')}）。任务 ${result.tasks.summary.total} 个，下一个可开始：${result.tasks.summary.next ?? '无'}。`
      },
    }),
  ]
}
