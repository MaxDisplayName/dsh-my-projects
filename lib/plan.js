import { mkdir, readFile, writeFile, rename, unlink, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'

export const TASK_STATUSES = ['todo', 'doing', 'blocked', 'done']

const STATUS_LABEL = { todo: '待办', doing: '进行中', blocked: '阻塞', done: '已完成' }
const STATUS_ORDER = { doing: 0, blocked: 1, todo: 2, done: 3 }

export const PLAN_DIR = path.join('docs', 'plan')
export const TASKS_FILE = path.join(PLAN_DIR, 'tasks.json')
export const PROGRESS_FILE = path.join(PLAN_DIR, 'progress.md')
export const PROTOCOL_FILE = path.join(PLAN_DIR, 'AGENTS-PROTOCOL.md')
export const CLI_FILE = path.join('scripts', 'plan.mjs')
export const AGENTS_FILE = 'AGENTS.md'
export const BLOCK_START = '<!-- dsh-my-projects:start -->'
export const BLOCK_END = '<!-- dsh-my-projects:end -->'

export function nowIso() {
  return new Date().toISOString()
}

export function emptyPlan(projectName) {
  return { version: 1, project: projectName, updatedAt: nowIso(), tasks: [] }
}

export async function readPlan(projectDir) {
  const file = path.join(projectDir, TASKS_FILE)
  try {
    const text = await readFile(file, 'utf8')
    const parsed = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || !Array.isArray(parsed.tasks)) {
      return { plan: null, error: '任务文件格式不正确' }
    }
    return { plan: normalizePlan(parsed), error: null }
  } catch (error) {
    if (error?.code === 'ENOENT') return { plan: null, error: null }
    return { plan: null, error: error instanceof Error ? error.message : '读取任务文件失败' }
  }
}

export function normalizePlan(raw) {
  const plan = {
    version: 1,
    project: typeof raw.project === 'string' ? raw.project : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : nowIso(),
    tasks: [],
  }
  const ids = new Set()
  for (const item of raw.tasks) {
    if (typeof item !== 'object' || item === null) continue
    const id = typeof item.id === 'string' && item.id.trim() !== '' ? item.id.trim() : undefined
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    if (id === undefined || title === '' || ids.has(id)) continue
    ids.add(id)
    const status = TASK_STATUSES.includes(item.status) ? item.status : 'todo'
    plan.tasks.push({
      id,
      title,
      description: typeof item.description === 'string' ? item.description : '',
      status,
      deps: Array.isArray(item.deps) ? item.deps.filter((dep) => typeof dep === 'string') : [],
      priority: typeof item.priority === 'string' && item.priority !== '' ? item.priority : 'P1',
      owner: typeof item.owner === 'string' ? item.owner : '',
      acceptance: Array.isArray(item.acceptance) ? item.acceptance.filter((line) => typeof line === 'string') : [],
      notes: Array.isArray(item.notes)
        ? item.notes
            .filter((note) => typeof note === 'object' && note !== null && typeof note.text === 'string')
            .map((note) => ({ at: typeof note.at === 'string' ? note.at : nowIso(), text: note.text }))
        : [],
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : nowIso(),
      updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : nowIso(),
    })
  }
  return plan
}

export async function writePlan(projectDir, plan) {
  const file = path.join(projectDir, TASKS_FILE)
  await mkdir(path.dirname(file), { recursive: true })
  const next = { ...normalizePlan(plan), updatedAt: nowIso() }
  const text = JSON.stringify(next, null, 2)
  const temp = `${file}.tmp`
  await writeFile(temp, text, 'utf8')
  await rename(temp, file)
  return next
}

async function acquireLock(projectDir) {
  const lock = path.join(projectDir, `${TASKS_FILE}.lock`)
  await mkdir(path.dirname(lock), { recursive: true })
  const started = Date.now()
  for (;;) {
    try {
      await writeFile(lock, String(process.pid), { flag: 'wx' })
      return lock
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      const info = await stat(lock).catch(() => undefined)
      if (info !== undefined && Date.now() - info.mtimeMs > 10000) {
        await unlink(lock).catch(() => undefined)
        continue
      }
      if (Date.now() - started > 4000) throw new Error('任务文件正被另一个进程修改，请稍后重试')
      await new Promise((resolve) => setTimeout(resolve, 80))
    }
  }
}

async function releaseLock(lock) {
  await unlink(lock).catch(() => undefined)
}

/** Read-modify-write one project's task file under a short cross-process lock. */
export async function mutatePlan(projectDir, mutator) {
  const lock = await acquireLock(projectDir)
  try {
    const { plan, error } = await readPlan(projectDir)
    if (plan === null) throw new Error(error ?? '没有任务文件')
    const next = await mutator(plan)
    return await writePlan(projectDir, next ?? plan)
  } finally {
    await releaseLock(lock)
  }
}

export function validatePlan(plan) {
  const problems = []
  const ids = new Set(plan.tasks.map((task) => task.id))
  for (const task of plan.tasks) {
    for (const dep of task.deps) {
      if (!ids.has(dep)) problems.push(`${task.id} 依赖了不存在的任务 ${dep}`)
    }
  }
  const visiting = new Set()
  const visited = new Set()
  const adjacency = new Map(plan.tasks.map((task) => [task.id, task.deps]))
  const visit = (id, trail) => {
    if (visiting.has(id)) {
      problems.push(`依赖出现环：${[...trail, id].join(' -> ')}`)
      return
    }
    if (visited.has(id)) return
    visiting.add(id)
    for (const dep of adjacency.get(id) ?? []) {
      if (adjacency.has(dep)) visit(dep, [...trail, id])
    }
    visiting.delete(id)
    visited.add(id)
  }
  for (const task of plan.tasks) visit(task.id, [])
  return problems
}

export function summarizePlan(plan) {
  const counts = { total: plan.tasks.length, todo: 0, doing: 0, blocked: 0, done: 0 }
  for (const task of plan.tasks) counts[task.status] += 1
  const percent = counts.total === 0 ? 0 : Math.round((counts.done / counts.total) * 100)
  const ready = plan.tasks.filter(
    (task) => task.status === 'todo' && task.deps.every((dep) => plan.tasks.find((other) => other.id === dep)?.status === 'done'),
  )
  const doing = plan.tasks.filter((task) => task.status === 'doing')
  return {
    ...counts,
    percent,
    ready: ready.length,
    next: ready[0]?.id ?? null,
    active: doing[0]?.id ?? null,
  }
}

export function sortTasks(tasks) {
  return [...tasks].sort((left, right) => {
    const statusDelta = STATUS_ORDER[left.status] - STATUS_ORDER[right.status]
    if (statusDelta !== 0) return statusDelta
    return left.id.localeCompare(right.id, 'zh-Hans-CN', { numeric: true })
  })
}

export function statusLabel(status) {
  return STATUS_LABEL[status] ?? status
}

/* ------------------------------------------------------------------ 协议文件 */

function cliSource() {
  return `#!/usr/bin/env node
// 由「我的项目」面板生成的任务命令行；直接读写 docs/plan/tasks.json。
import { readFileSync, writeFileSync, mkdirSync, existsSync, openSync, closeSync, unlinkSync, statSync, renameSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const root = resolve(process.cwd())
const file = join(root, 'docs', 'plan', 'tasks.json')
const progress = join(root, 'docs', 'plan', 'progress.md')

function fail(message) {
  console.error(message)
  process.exit(1)
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function acquireLock() {
  const lock = file + '.lock'
  const started = Date.now()
  for (;;) {
    try {
      const fd = openSync(lock, 'wx')
      closeSync(fd)
      return lock
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      try {
        const info = statSync(lock)
        if (Date.now() - info.mtimeMs > 10000) {
          unlinkSync(lock)
          continue
        }
      } catch {
        /* 锁刚释放 */
      }
      if (Date.now() - started > 4000) fail('任务文件正被另一个进程修改，请稍后重试')
      sleep(80)
    }
  }
}

function releaseLock(lock) {
  try {
    unlinkSync(lock)
  } catch {
    /* 已释放 */
  }
}

function load() {
  if (!existsSync(file)) fail('没有找到 docs/plan/tasks.json，请先在面板里生成任务规划')
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    fail('docs/plan/tasks.json 不是有效 JSON')
  }
}

function save(plan) {
  plan.updatedAt = new Date().toISOString()
  mkdirSync(dirname(file), { recursive: true })
  const temp = file + '.tmp'
  writeFileSync(temp, JSON.stringify(plan, null, 2) + '\\n', 'utf8')
  renameSync(temp, file)
}

function log(line) {
  mkdirSync(dirname(progress), { recursive: true })
  const header = existsSync(progress) ? '' : '# 开发进度\\n'
  const entry = header + '\\n- ' + new Date().toISOString() + ' ' + line + '\\n'
  writeFileSync(progress, existsSync(progress) ? readFileSync(progress, 'utf8') + entry : entry, 'utf8')
}

function find(plan, id) {
  const task = plan.tasks.find((item) => item.id === id)
  if (!task) fail('没有任务 ' + id)
  return task
}

function percent(plan) {
  const done = plan.tasks.filter((task) => task.status === 'done').length
  return plan.tasks.length === 0 ? 0 : Math.round((done / plan.tasks.length) * 100)
}

function ready(plan) {
  const done = new Set(plan.tasks.filter((task) => task.status === 'done').map((task) => task.id))
  return plan.tasks.filter((task) => task.status === 'todo' && task.deps.every((dep) => done.has(dep)))
}

const [command, ...args] = process.argv.slice(2)
const json = args.includes('--json')
const noteIndex = args.indexOf('--note')
const note = noteIndex === -1 ? '' : args.slice(noteIndex + 1).filter((part) => !part.startsWith('--')).join(' ')
const positional = args.filter((part, index) => !part.startsWith('--') && (noteIndex === -1 || index < noteIndex))
const mutating = ['start', 'done', 'block', 'add'].includes(command)
const lock = mutating ? acquireLock() : null
const plan = ['init'].includes(command) ? null : load()

switch (command) {
  case 'list':
    if (!plan) fail('没有任务文件')
    if (json) console.log(JSON.stringify(plan.tasks, null, 2))
    else for (const task of plan.tasks) console.log(task.id + ' [' + task.status + '] ' + task.title)
    break
  case 'next': {
    if (!plan) fail('没有任务文件')
    const next = ready(plan)[0]
    if (!next) fail('没有可开始的任务（可能都已完成或都被依赖阻塞）')
    if (json) console.log(JSON.stringify({ id: next.id, title: next.title, description: next.description, acceptance: next.acceptance, deps: next.deps }, null, 2))
    else console.log(next.id + ' ' + next.title)
    break
  }
  case 'start':
  case 'doing': {
    if (!plan) fail('没有任务文件')
    const task = find(plan, positional[0])
    task.status = 'doing'
    task.updatedAt = new Date().toISOString()
    save(plan)
    log('开始 ' + task.id + ' ' + task.title + (note ? '：' + note : ''))
    console.log('已开始 ' + task.id)
    break
  }
  case 'done': {
    if (!plan) fail('没有任务文件')
    const task = find(plan, positional[0])
    const pending = task.deps.filter((dep) => plan.tasks.find((item) => item.id === dep)?.status !== 'done')
    if (pending.length > 0) fail('前置任务未完成：' + pending.join(', '))
    task.status = 'done'
    task.updatedAt = new Date().toISOString()
    if (note) task.notes.push({ at: new Date().toISOString(), text: note })
    save(plan)
    log('完成 ' + task.id + ' ' + task.title + (note ? '：' + note : ''))
    console.log('已完成 ' + task.id + '，总进度 ' + percent(plan) + '%')
    break
  }
  case 'block': {
    if (!plan) fail('没有任务文件')
    const task = find(plan, positional[0])
    task.status = 'blocked'
    task.updatedAt = new Date().toISOString()
    if (note) task.notes.push({ at: new Date().toISOString(), text: note })
    save(plan)
    log('阻塞 ' + task.id + ' ' + task.title + (note ? '：' + note : ''))
    console.log('已标记阻塞 ' + task.id)
    break
  }
  case 'add': {
    if (!plan) fail('没有任务文件')
    const depIndex = args.indexOf('--deps')
    const deps = depIndex === -1
      ? []
      : (args[depIndex + 1] ?? '').split(',').map((part) => part.trim()).filter((part) => part !== '')
    const priorityIndex = args.indexOf('--priority')
    const priority = priorityIndex === -1 ? 'P1' : (args[priorityIndex + 1] ?? 'P1')
    if (!['P0', 'P1', 'P2'].includes(priority)) fail('优先级只能是 P0/P1/P2')
    const skip = new Set()
    for (const flag of ['--note', '--deps', '--priority']) {
      const index = args.indexOf(flag)
      if (index === -1) continue
      skip.add(index)
      let cursor = index + 1
      while (cursor < args.length && !args[cursor].startsWith('--')) {
        skip.add(cursor)
        cursor += 1
      }
    }
    const title = args.filter((part, index) => !part.startsWith('--') && !skip.has(index)).join(' ').trim()
    if (!title) fail('用法：plan.mjs add "任务标题" [--deps T1,T2] [--priority P1]')
    for (const dep of deps) {
      if (!plan.tasks.some((task) => task.id === dep)) fail('依赖的任务不存在：' + dep)
    }
    const used = new Set(plan.tasks.map((task) => task.id))
    let number = 1
    while (used.has('T' + number)) number += 1
    const id = 'T' + number
    plan.tasks.push({ id, title, description: '', status: 'todo', deps, priority, owner: '', acceptance: [], notes: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() })
    save(plan)
    console.log('已新增 ' + id + ' ' + title + (deps.length > 0 ? '（依赖 ' + deps.join(',') + '）' : ''))
    break
  }
  case 'progress': {
    if (!plan) fail('没有任务文件')
    const counts = { todo: 0, doing: 0, blocked: 0, done: 0 }
    for (const task of plan.tasks) counts[task.status] += 1
    console.log('进度 ' + percent(plan) + '% · 完成 ' + counts.done + '/' + plan.tasks.length + ' · 进行中 ' + counts.doing + ' · 阻塞 ' + counts.blocked + ' · 待办 ' + counts.todo)
    break
  }
  case 'show': {
    if (!plan) fail('没有任务文件')
    const task = find(plan, positional[0])
    console.log(JSON.stringify(task, null, 2))
    break
  }
  default:
    console.log('用法: node scripts/plan.mjs <list|next|start|done|block|add|progress|show> [参数] [--json] [--note 说明]')
}

if (lock) releaseLock(lock)
`
}

export function agentsBlock(projectName) {
  return `${BLOCK_START}
## 开发任务协议（由「我的项目」面板维护）

本项目使用 \`docs/plan/tasks.json\` 记录任务、依赖与状态。开始编码前先读它，再按下面的顺序执行：

1. \`node scripts/plan.mjs next --json\` 取出下一个可开始任务及其验收标准。
2. \`node scripts/plan.mjs start <任务ID>\` 标记开始。
3. 完成任务并自检后执行 \`node scripts/plan.mjs done <任务ID> --note "改了什么、验证结果"\`。
4. 遇到阻塞执行 \`node scripts/plan.mjs block <任务ID> --note "卡在哪"\`。

规则：不要手动编辑 \`tasks.json\`；一次只推进一个任务；\`done\` 前必须满足该任务的 \`acceptance\`；详细协议见 \`docs/plan/AGENTS-PROTOCOL.md\`。
${BLOCK_END}`
}

export function protocolDocument(projectName) {
  const plan = `docs/plan/tasks.json`
  return `# 开发任务协议

本文件说明外部编程 Agent 如何与「我的项目」面板协作。面板读取 ${plan} 渲染进度，命令行脚本负责安全地修改它。

## 数据

\`${plan}\` 结构：

\`\`\`json
{
  "version": 1,
  "project": "${projectName}",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "tasks": [
    {
      "id": "T1",
      "title": "任务标题",
      "description": "要做什么",
      "status": "todo | doing | blocked | done",
      "deps": ["T0"],
      "priority": "P0 | P1 | P2",
      "acceptance": ["可验证的验收标准"],
      "notes": [{ "at": "ISO 时间", "text": "进展或结论" }]
    }
  ]
}
\`\`\`

## 命令

在项目根目录执行：

\`\`\`bash
node scripts/plan.mjs list            # 列出全部任务
node scripts/plan.mjs next --json     # 下一个可开始任务（依赖已完成）
node scripts/plan.mjs start T3        # 标记开始
node scripts/plan.mjs done T3 --note "实现并跑通测试"
node scripts/plan.mjs block T3 --note "等待接口联调"
node scripts/plan.mjs add "新增任务" --deps T3
node scripts/plan.mjs progress        # 进度百分比
node scripts/plan.mjs show T3         # 单个任务详情
\`\`\`

## 约束

- 只用命令改状态，不手写 JSON。面板与命令行都会读同一份文件。
- 面板与命令行同时修改时用短文件锁互斥；提示被占用时等几秒再试。
- \`done\` 会检查前置任务是否全部完成。
- 每次 \`done\` 的 \`--note\` 写清修改点和验证结果，会追加到 \`docs/plan/progress.md\`。
- 任务粒度：一个任务对应一次可独立验证的改动，避免把整个模块塞进一个任务。
`
}

export function renderAgentsFile(existing, projectName) {
  const block = agentsBlock(projectName)
  if (typeof existing !== 'string' || existing.trim() === '') {
    return `# AGENTS.md\n\n本文件给编程 Agent 阅读。\n\n${block}\n`
  }
  const start = existing.indexOf(BLOCK_START)
  const end = existing.indexOf(BLOCK_END)
  if (start !== -1 && end !== -1 && end > start) {
    return existing.slice(0, start) + block + existing.slice(end + BLOCK_END.length)
  }
  return `${existing.replace(/\s+$/, '')}\n\n${block}\n`
}

/** Write the plan, protocol document, CLI, and the managed AGENTS.md block. */
export async function installProtocol(projectDir, projectName, plan) {
  const written = []
  const lock = await acquireLock(projectDir)
  let nextPlan
  try {
    nextPlan = await writePlan(projectDir, plan)
  } finally {
    await releaseLock(lock)
  }
  written.push(TASKS_FILE)

  await mkdir(path.join(projectDir, PLAN_DIR), { recursive: true })
  await writeFile(path.join(projectDir, PROTOCOL_FILE), protocolDocument(projectName), 'utf8')
  written.push(PROTOCOL_FILE)

  if (!existsSync(path.join(projectDir, PROGRESS_FILE))) {
    await writeFile(path.join(projectDir, PROGRESS_FILE), `# 开发进度\n\n- ${nowIso()} 生成任务规划\n`, 'utf8')
    written.push(PROGRESS_FILE)
  }

  await mkdir(path.join(projectDir, 'scripts'), { recursive: true })
  await writeFile(path.join(projectDir, CLI_FILE), cliSource(), 'utf8')
  written.push(CLI_FILE)

  const agentsPath = path.join(projectDir, AGENTS_FILE)
  let existing = null
  try {
    existing = await readFile(agentsPath, 'utf8')
  } catch {
    existing = null
  }
  await writeFile(agentsPath, renderAgentsFile(existing, projectName), 'utf8')
  written.push(AGENTS_FILE)

  return { plan: nextPlan, written }
}
