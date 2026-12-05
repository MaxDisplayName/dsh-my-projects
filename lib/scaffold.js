import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

export const DOC_CATEGORIES = [
  { file: '01-需求与范围.md', label: '需求与范围', kind: '需求与产品' },
  { file: '02-技术架构.md', label: '技术架构', kind: '架构与技术栈' },
  { file: '03-设计决策.md', label: '设计决策', kind: '设计决策' },
  { file: '04-迭代计划.md', label: '迭代计划', kind: '进度与路线' },
  { file: '05-开发日志.md', label: '开发日志', kind: '进度与路线' },
  { file: '06-测试与验收.md', label: '测试与验收', kind: '测试与评测' },
  { file: '07-部署与运维.md', label: '部署与运维', kind: '部署与运维' },
  { file: '08-经验复盘.md', label: '经验复盘', kind: '经验与复盘' },
]

function today() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function sanitizeSlug(raw) {
  const trimmed = String(raw ?? '').trim()
  if (trimmed === '') throw new Error('请填写项目名称')
  const cleaned = trimmed
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  if (cleaned === '' || cleaned === '.' || cleaned === '..') throw new Error('项目名称不能用作文件夹名')
  return cleaned.slice(0, 64)
}

function stackTable(stack) {
  const items = (stack ?? []).map((item) => String(item).trim()).filter((item) => item !== '')
  if (items.length === 0) return '_待补充_\n'
  return ['| 分类 | 技术 | 版本 |', '| --- | --- | --- |', ...items.map((item) => {
    const parts = item.split(/[@\s]+/)
    return `| 待分类 | ${parts[0] ?? item} | ${parts[1] ?? '—'} |`
  })].join('\n') + '\n'
}

function readmeTemplate({ title, summary, stack, category }) {
  return `# ${title}

${summary ?? '一句话说明这个项目解决什么问题。'}

## 基本信息

- 分类：${category ?? '待补充'}
- 状态：进行中

## 技术栈

${stackTable(stack)}
## 目录约定

| 位置 | 内容 |
| --- | --- |
| \`docs/01-需求与范围.md\` | 要解决的问题、范围、验收标准 |
| \`docs/02-技术架构.md\` | 模块划分、数据流、关键接口 |
| \`docs/03-设计决策.md\` | 关键取舍与代价，一条一个决策 |
| \`docs/04-迭代计划.md\` | 里程碑与每轮目标 |
| \`docs/05-开发日志.md\` | 每次开发的日期、内容、结论 |
| \`docs/06-测试与验收.md\` | 测试范围、通过标准、结果 |
| \`docs/07-部署与运维.md\` | 环境、启动、回滚 |
| \`docs/08-经验复盘.md\` | 踩坑与可复用结论 |

## 快速开始

\`\`\`bash
# 填写启动命令
\`\`\`
`
}

function docTemplate(file, { title }) {
  const header = `# ${title} · ${file.replace(/^\d+-/, '').replace(/\.md$/, '')}\n\n> 更新：${today()}\n\n`
  switch (file) {
    case '01-需求与范围.md':
      return `${header}## 背景

要解决什么问题，谁在用。

## 范围

- 做：
- 不做：

## 验收标准

- [ ] 
`
    case '02-技术架构.md':
      return `${header}## 模块

| 模块 | 职责 | 入口文件 |
| --- | --- | --- |
|  |  |  |

## 数据流

\`\`\`text
输入 -> 处理 -> 输出
\`\`\`

## 关键接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
|  |  |  |
`
    case '03-设计决策.md':
      return `${header}## 决策记录

### D-001 标题

- 背景：
- 选项：
- 结论：
- 代价：
`
    case '04-迭代计划.md':
      return `${header}## 里程碑

| 阶段 | 目标 | 完成标准 | 状态 |
| --- | --- | --- | --- |
| M0 | 骨架可运行 |  | 未开始 |

## 当前迭代

- 目标：
- 任务：
`
    case '05-开发日志.md':
      return `${header}## ${today()}

- 做了什么：
- 结果：
- 下一步：
`
    case '06-测试与验收.md':
      return `${header}## 范围

## 用例

| 用例 | 步骤 | 期望 | 结果 |
| --- | --- | --- | --- |
|  |  |  |  |

## 已知问题
`
    case '07-部署与运维.md':
      return `${header}## 环境

## 启动

\`\`\`bash
\`\`\`

## 回滚
`
    case '08-经验复盘.md':
      return `${header}## 踩坑

| 现象 | 原因 | 处理 |
| --- | --- | --- |
|  |  |  |

## 可复用结论
`
    default:
      return header
  }
}

function gitignoreTemplate() {
  return [
    'node_modules/',
    'dist/',
    'build/',
    'target/',
    '.venv/',
    'venv/',
    '__pycache__/',
    '*.pyc',
    '.env',
    '.env.local',
    '.DS_Store',
    'Thumbs.db',
    '',
  ].join('\n')
}

function vaultNoteTemplate({ title, summary, stack, category, sourcePath }) {
  const tags = ['project']
  if (category !== undefined && category !== '') tags.push(category)
  const stackTags = (stack ?? []).slice(0, 6).map((item) => String(item).split(/[@\s]+/)[0]).filter(Boolean)
  return [
    '---',
    `title: "${title}"`,
    'type: project',
    `status: ${'active'}`,
    `created: "${today()}"`,
    `updated: "${today()}"`,
    `tags: [${[...tags, ...stackTags].join(', ')}]`,
    `summary: "${String(summary ?? '').replace(/"/g, "'")}"`,
    `source-code: "${sourcePath.replace(/\\/g, '\\\\')}"`,
    '---',
    '',
    `# ${title}`,
    '',
    summary ?? '',
    '',
    '## 项目信息',
    '',
    `- 代码目录：\`${sourcePath}\``,
    `- 分类：${category ?? '待补充'}`,
    `- 技术栈：${(stack ?? []).join('、') || '待补充'}`,
    '',
    '## 文档',
    '',
    '| 文件 | 内容 |',
    '| --- | --- |',
    ...DOC_CATEGORIES.map((entry) => `| ${entry.file} | ${entry.label} |`),
    '',
    '## 更新记录',
    '',
    `### ${today()}`,
    '',
    '- 建项：生成项目骨架与文档分类。',
    '',
  ].join('\n')
}

/** Create a project folder with the standard document set, plus its vault note. */
export async function createProject({ rootDir, vaultDir, name, summary, stack, category, makeVaultNote = true }) {
  const slug = sanitizeSlug(name)
  const dir = path.join(rootDir, slug)
  const stackList = Array.isArray(stack) ? stack : String(stack ?? '').split(/[,，、;；\n]/).map((item) => item.trim()).filter((item) => item !== '')
  const context = { title: name.trim(), summary: summary?.trim(), stack: stackList, category }

  await mkdir(path.join(dir, 'docs'), { recursive: true })
  await writeFile(path.join(dir, 'README.md'), readmeTemplate(context), 'utf8')
  await writeFile(path.join(dir, '.gitignore'), gitignoreTemplate(), 'utf8')
  await writeFile(path.join(dir, 'CHANGELOG.md'), `# 变更记录\n\n## ${today()}\n\n- 建项。\n`, 'utf8')
  for (const entry of DOC_CATEGORIES) {
    await writeFile(path.join(dir, 'docs', entry.file), docTemplate(entry.file, context), 'utf8')
  }

  const written = [dir]
  if (makeVaultNote && vaultDir !== undefined && vaultDir !== '') {
    const noteDir = path.join(vaultDir, 'projects', slug)
    await mkdir(noteDir, { recursive: true })
    const notePath = path.join(noteDir, `${slug}.md`)
    await writeFile(notePath, vaultNoteTemplate({ ...context, sourcePath: dir }), 'utf8')
    written.push(notePath)
  }

  return { slug, dir, written }
}
