#!/usr/bin/env node
// 「我的项目」外部 Agent 命令行。由插件安装到 agent-kit 目录，不依赖插件运行。
import { readFile, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createProject, sanitizeSlug } from './scaffold.js'
import { installProtocol, normalizePlan, readPlan, validatePlan } from './plan.js'

const KIT_DIR = path.dirname(fileURLToPath(import.meta.url))
const PRIORITIES = new Set(['P0', 'P1', 'P2'])
const USAGE = `用法：
  cli.mjs init --name <名称> [--summary <简介>] [--stack <技术栈>] [--category <分类>] [--no-vault-note] [--json]
  cli.mjs plan [--dir <项目目录>] --file <规划 JSON 或 -> [--replace] [--json]
  cli.mjs help`

class CliError extends Error {}

function fail(message) {
  throw new CliError(message)
}

function parseFlags(argv) {
  const flags = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (typeof arg !== 'string' || !arg.startsWith('--') || arg === '--') {
      flags._ = arg
      continue
    }
    const eq = arg.indexOf('=')
    if (eq !== -1) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      continue
    }
    const key = arg.slice(2)
    const next = argv[index + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next
      index += 1
    } else {
      flags[key] = true
    }
  }
  return flags
}

async function resolveDataFile() {
  if (process.env.MY_PROJECTS_DATA_FILE) return process.env.MY_PROJECTS_DATA_FILE
  try {
    const config = JSON.parse(await readFile(path.join(KIT_DIR, 'config.json'), 'utf8'))
    if (typeof config.dataFile === 'string' && config.dataFile !== '') return config.dataFile
  } catch {
    /* 使用下面的回退路径 */
  }
  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME !== '' ? process.env.DSH_HOME : path.join(os.homedir(), '.dsh')
  const candidates = [path.join(dshHome, 'my-projects', 'data.json')]
  if (process.env.DSH_PROFILE_DIR) candidates.push(path.join(process.env.DSH_PROFILE_DIR, 'state', 'my-projects', 'data.json'))
  for (const candidate of candidates) {
    try {
      await stat(candidate)
      return candidate
    } catch {
      /* 试下一个 */
    }
  }
  return candidates[0]
}

async function loadSettings() {
  const dataFile = await resolveDataFile()
  let text
  try {
    text = await readFile(dataFile, 'utf8')
  } catch {
    fail(`找不到插件设置（${dataFile}）。先在 DSH 里打开「我的项目」完成目录设置，并在设置里安装外部 Agent 技能。`)
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    fail(`插件设置不是有效 JSON：${dataFile}`)
  }
  const settings = parsed && typeof parsed.settings === 'object' && parsed.settings !== null ? parsed.settings : {}
  return {
    dataFile,
    rootDir: typeof settings.rootDir === 'string' ? settings.rootDir.trim() : '',
    vaultDir: typeof settings.vaultDir === 'string' ? settings.vaultDir.trim() : '',
    extraProjects: Array.isArray(settings.extraProjects) ? settings.extraProjects.filter((item) => typeof item === 'string' && item.trim() !== '') : [],
  }
}

async function directoryExists(target) {
  try {
    return (await stat(target)).isDirectory()
  } catch {
    return false
  }
}

function samePath(left, right) {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function isManagedProject(settings, dir) {
  const target = path.resolve(dir)
  if (settings.rootDir !== '' && samePath(path.dirname(target), settings.rootDir)) return true
  return settings.extraProjects.some((entry) => samePath(entry, target))
}

function readStack(flags) {
  if (flags.stack === undefined || flags.stack === true) return []
  return String(flags.stack)
    .split(/[,，、;；\n]/)
    .map((item) => item.trim())
    .filter((item) => item !== '')
}

async function commandInit(flags) {
  const name = typeof flags.name === 'string' ? flags.name.trim() : ''
  if (name === '') fail('缺少项目名称：init --name "项目名"')
  const settings = await loadSettings()
  if (settings.rootDir === '') fail('插件还没有设置项目根目录。先在 DSH 打开「我的项目 → 设置」选择根目录，再重试。')
  if (!(await directoryExists(settings.rootDir))) fail(`项目根目录不存在：${settings.rootDir}。请在 DSH「我的项目 → 设置」里重新选择。`)
  if (settings.vaultDir !== '' && !(await directoryExists(settings.vaultDir))) {
    fail(`知识库目录不存在：${settings.vaultDir}。可在插件设置里修正，或加 --no-vault-note 只建项目。`)
  }
  const slug = sanitizeSlug(name)
  const dir = path.join(settings.rootDir, slug)
  try {
    await stat(dir)
    fail(`目录已存在：${dir}。换一个项目名称；不会覆盖已有目录。`)
  } catch (error) {
    if (error instanceof CliError) throw error
    /* ENOENT 才是可以创建的新目录 */
  }
  const makeVaultNote = flags['no-vault-note'] !== true && settings.vaultDir !== ''
  const created = await createProject({
    rootDir: settings.rootDir,
    vaultDir: settings.vaultDir,
    name,
    summary: typeof flags.summary === 'string' ? flags.summary : undefined,
    stack: readStack(flags),
    category: typeof flags.category === 'string' ? flags.category : undefined,
    makeVaultNote,
  })
  const result = { ok: true, command: 'init', name, slug: created.slug, dir: created.dir, files: created.written, vaultNote: makeVaultNote }
  if (flags.json === true) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(`已创建项目 ${created.slug}`)
    console.log(`目录：${created.dir}`)
    console.log(`写入：${created.written.length} 个位置（项目骨架${makeVaultNote ? ' + 知识库笔记' : ''}）`)
    console.log('下一步：需要任务规划时使用 my-projects-plan 技能。')
  }
}

function strictPlan(raw, dir) {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray(raw.tasks) ? raw.tasks : null
  if (list === null) fail('规划 JSON 需要 {"tasks":[...]} 或直接是任务数组。')
  if (list.length === 0) fail('任务列表为空，至少需要一个任务。')
  const ids = new Set()
  const tasks = []
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index]
    const where = `第 ${index + 1} 个任务`
    if (item === null || typeof item !== 'object' || Array.isArray(item)) fail(`${where}必须是对象。`)
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (id === '') fail(`${where}缺少 id。`)
    if (ids.has(id)) fail(`任务 id 重复：${id}`)
    ids.add(id)
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    if (title === '') fail(`${id} 缺少 title。`)
    const acceptance = Array.isArray(item.acceptance)
      ? item.acceptance.map((line) => (typeof line === 'string' ? line.trim() : '')).filter((line) => line !== '')
      : []
    if (acceptance.length === 0) fail(`${id} 至少要有一条 acceptance 验收标准。`)
    const deps = item.deps === undefined ? [] : item.deps
    if (!Array.isArray(deps) || deps.some((dep) => typeof dep !== 'string' || dep.trim() === '')) fail(`${id} 的 deps 必须是任务 ID 字符串数组。`)
    const priority = item.priority === undefined ? 'P1' : item.priority
    if (!PRIORITIES.has(priority)) fail(`${id} 的 priority 只能是 P0、P1、P2。`)
    tasks.push({
      id,
      title,
      description: typeof item.description === 'string' ? item.description : '',
      status: 'todo',
      deps: [...new Set(deps.map((dep) => dep.trim()))],
      priority,
      owner: '',
      acceptance,
      notes: [],
    })
  }
  for (const task of tasks) {
    for (const dep of task.deps) {
      if (!ids.has(dep)) fail(`${task.id} 依赖了不存在的任务 ${dep}。`)
    }
  }
  const plan = normalizePlan({ project: path.basename(dir), tasks })
  const problems = validatePlan(plan)
  if (problems.length > 0) fail(problems.join('；'))
  return plan
}

async function readStdin() {
  let text = ''
  for await (const chunk of process.stdin) text += chunk
  return text
}

async function commandPlan(flags) {
  const dir = path.resolve(typeof flags.dir === 'string' ? flags.dir : process.cwd())
  if (!(await directoryExists(dir))) fail(`项目目录不存在：${dir}`)
  const settings = await loadSettings()
  if (!isManagedProject(settings, dir)) {
    fail(`这个目录不在插件管理范围内：${dir}。先在 DSH「我的项目 → 设置」里添加它，或把它放到项目根目录下。`)
  }
  let file = typeof flags.file === 'string' ? flags.file : ''
  if (flags.stdin === true) file = '-'
  if (file === '') fail('缺少规划文件：plan --file <规划 JSON>（用 - 从标准输入读取）。')
  let text
  try {
    text = file === '-' ? await readStdin() : await readFile(path.resolve(file), 'utf8')
  } catch {
    fail(`读不到规划文件：${file}`)
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    fail('规划文件不是有效 JSON。')
  }
  const plan = strictPlan(raw, dir)
  const existing = await readPlan(dir)
  if (existing.error) fail(`现有任务文件损坏：${existing.error}。没有覆盖它。`)
  if (existing.plan !== null && existing.plan.tasks.length > 0 && flags.replace !== true) {
    fail(`项目已有 ${existing.plan.tasks.length} 个任务。要重排请先征得用户同意，再加 --replace；progress.md 历史会保留。`)
  }
  const result = await installProtocol(dir, path.basename(dir), plan)
  const output = { ok: true, command: 'plan', project: path.basename(dir), dir, taskCount: result.plan.tasks.length, ids: result.plan.tasks.map((task) => task.id), files: result.written, replaced: existing.plan !== null && existing.plan.tasks.length > 0 }
  if (flags.json === true) console.log(JSON.stringify(output, null, 2))
  else {
    console.log(`${output.replaced ? '已替换' : '已写入'}任务规划：${output.taskCount} 个任务（${output.ids.join('、')}）`)
    console.log(`写入：${result.written.join('、')}`)
    console.log(`面板刷新后可在「我的项目」查看任务看板。下一任务：node scripts/plan.mjs next --json`)
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const command = argv[0]
  const flags = parseFlags(argv.slice(1))
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') {
    console.log(USAGE)
    return
  }
  if (command === 'init') return commandInit(flags)
  if (command === 'plan') return commandPlan(flags)
  fail(`未知命令：${command}\n${USAGE}`)
}

main().catch((error) => {
  console.error(error instanceof CliError ? `错误：${error.message}` : error instanceof Error ? `错误：${error.message}` : String(error))
  process.exit(1)
})
