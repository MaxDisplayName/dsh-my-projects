import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { isIPv4 } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { looksTemplate, listProjectDirs, scanProject } from './lib/detect.js'
import { matchEntry, scanVault } from './lib/vault.js'
import { createProject } from './lib/scaffold.js'
import { appendChatLog, createChatRunner, readChatLog } from './lib/chat.js'
import { installProtocol, mutatePlan, normalizePlan, readPlan, sortTasks, summarizePlan, validatePlan } from './lib/plan.js'
import { createTools } from './lib/tools.js'
import { registerSkill } from './lib/skill.js'
import { AGENT_TARGETS, agentSkillStatus, ensureAgentKit, installAgentSkills } from './lib/agentKit.js'

const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_VERSION = JSON.parse(readFileSync(path.join(PLUGIN_DIR, 'package.json'), 'utf8')).version
const ASSETS_DIR = path.join(PLUGIN_DIR, 'assets')
const LIB_DIR = path.join(PLUGIN_DIR, 'lib')

const ROUTE_PREFIX = '/my-projects/api'
const VENDOR_PREFIX = '/my-projects/vendor'
const VENDOR_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'vendor')
const VENDOR_FILES = new Map([
  ['marked.esm.js', 'text/javascript; charset=utf-8'],
  ['purify.es.mjs', 'text/javascript; charset=utf-8'],
])
const MEDIA_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.svg', 'image/svg+xml'],
  ['.ico', 'image/x-icon'],
  ['.pdf', 'application/pdf'],
  ['.md', 'text/markdown; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
])
const MAX_BODY_BYTES = 65536
const CACHE_TTL_MS = 120000

/* ------------------------------------------------------------------ 本机围栏 */

function isLoopbackAddress(address) {
  if (typeof address !== 'string') return false
  const normalized = address.toLowerCase()
  if (normalized === '::1') return true
  if (normalized.startsWith('::ffff:')) return isIPv4(normalized.slice(7)) && normalized.slice(7).startsWith('127.')
  return isIPv4(normalized) && normalized.startsWith('127.')
}

function isLoopbackHostname(hostname) {
  if (hostname === 'localhost' || hostname === '[::1]') return true
  return isIPv4(hostname) && hostname.startsWith('127.')
}

function isTrustedRequest(request) {
  if (!isLoopbackAddress(request.socket?.remoteAddress)) return false
  const host = request.headers.host
  if (typeof host !== 'string') return false
  let hostUrl
  try {
    hostUrl = new URL(`http://${host}`)
  } catch {
    return false
  }
  if (!isLoopbackHostname(hostUrl.hostname)) return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === hostUrl.host
  } catch {
    return false
  }
}

/* ------------------------------------------------------------------ HTTP 工具 */

function sendJson(response, status, body) {
  const text = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(text)),
    'cache-control': 'no-store',
  })
  response.end(text)
}

function sendError(response, status, message) {
  sendJson(response, status, { ok: false, error: message })
}

async function readJsonBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.byteLength
    if (size > MAX_BODY_BYTES) throw new Error('请求内容过大')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new Error('请求内容不是有效的 JSON')
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('请求内容必须是对象')
  }
  return parsed
}

/* ------------------------------------------------------------------ 数据存储 */

function dataDirectory() {
  const home = os.homedir()
  const dshHome = process.env.DSH_HOME && process.env.DSH_HOME !== '' ? process.env.DSH_HOME : path.join(home, '.dsh')
  const profileDir = process.env.DSH_PROFILE_DIR
  return profileDir && profileDir !== '' ? path.join(profileDir, 'state', 'my-projects') : path.join(dshHome, 'my-projects')
}

async function readStore(file) {
  try {
    const text = await readFile(file, 'utf8')
    const parsed = JSON.parse(text)
    if (typeof parsed === 'object' && parsed !== null) {
      return {
        overrides: parsed.overrides ?? {},
        created: parsed.created ?? {},
        groups: Array.isArray(parsed.groups) ? parsed.groups.filter((group) => typeof group?.id === 'string' && typeof group?.name === 'string') : [],
        order: Array.isArray(parsed.order) ? parsed.order.filter((name) => typeof name === 'string') : [],
        settings: typeof parsed.settings === 'object' && parsed.settings !== null ? parsed.settings : {},
      }
    }
  } catch {
    /* 首次运行没有数据文件 */
  }
  return { overrides: {}, created: {}, groups: [], order: [], settings: {} }
}

async function writeStore(file, store) {
  await mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp`
  await writeFile(temp, JSON.stringify(store, null, 2), 'utf8')
  await rename(temp, file).catch(async () => {
    await writeFile(file, JSON.stringify(store, null, 2), 'utf8')
  })
}

/* ------------------------------------------------------------------ 合并 */

function noteBrief(note) {
  return {
    title: note.title,
    kind: note.kind,
    file: note.file,
    mtime: note.mtime,
  }
}

const STATUS_ALIASES = new Map([
  ['active', 'active'],
  ['活跃', 'active'],
  ['进行中', 'active'],
  ['开发中', 'active'],
  ['draft', 'active'],
  ['design', 'active'],
  ['设计阶段', 'active'],
  ['规划中', 'active'],
  ['in progress', 'active'],
  ['paused', 'paused'],
  ['搁置', 'paused'],
  ['暂停', 'paused'],
  ['archived', 'archived'],
  ['归档', 'archived'],
  ['done', 'archived'],
  ['已完成', 'archived'],
  ['complete', 'archived'],
  ['completed', 'archived'],
])

function normalizeStatus(value) {
  if (typeof value !== 'string') return undefined
  const hit = STATUS_ALIASES.get(value.trim().toLowerCase())
  return hit ?? STATUS_ALIASES.get(value.trim())
}

function mergeProject(scanned, vaultEntry, override) {
  const manual = override ?? {}
  const manualSummary = typeof manual.summary === 'string' ? manual.summary.trim() : ''
  const vaultSummary = typeof vaultEntry?.summary === 'string' ? vaultEntry.summary.trim() : ''
  const vaultExcerpt = typeof vaultEntry?.main?.excerpt === 'string' ? vaultEntry.main.excerpt : ''
  const readmeUsable = typeof scanned.summary === 'string' && !looksTemplate(scanned.summary)
  const summary =
    manualSummary !== ''
      ? manualSummary
      : vaultSummary !== ''
        ? vaultSummary
        : readmeUsable
          ? scanned.summary
          : vaultExcerpt !== ''
            ? vaultExcerpt
            : scanned.summary
  const summarySource =
    manualSummary !== ''
      ? 'manual'
      : vaultSummary !== ''
        ? 'vault'
        : readmeUsable
          ? 'readme'
          : vaultExcerpt !== ''
            ? 'vault'
            : 'none'

  const vaultStatus = normalizeStatus(vaultEntry?.status)
  const status = normalizeStatus(manual.status) ?? vaultStatus ?? scanned.derivedStatus
  const manualTitle = typeof manual.title === 'string' ? manual.title.trim() : ''
  const vaultTitle = typeof vaultEntry?.title === 'string' ? vaultEntry.title.trim() : ''
  const title = manualTitle !== '' ? manualTitle : vaultTitle !== '' ? vaultTitle : scanned.title
  const version = typeof manual.version === 'string' && manual.version.trim() !== '' ? manual.version.trim() : scanned.version
  const category = typeof manual.category === 'string' && manual.category.trim() !== '' ? manual.category.trim() : scanned.derivedCategory
  const manualStack = Array.isArray(manual.stack) ? manual.stack.filter((item) => typeof item === 'string' && item.trim() !== '') : undefined

  const tags = Array.isArray(manual.tags) ? manual.tags.filter((item) => typeof item === 'string' && item.trim() !== '') : []
  if (vaultEntry !== undefined && Array.isArray(vaultEntry.tags)) {
    for (const tag of vaultEntry.tags) {
      if (typeof tag === 'string' && !tags.includes(tag) && tags.length < 12) tags.push(tag)
    }
  }

  const notes = vaultEntry?.notes?.map(noteBrief) ?? []
  const kinds = new Set(notes.map((note) => note.kind))

  return {
    name: scanned.name,
    path: scanned.path,
    title,
    version: version ?? null,
    summary: summary ?? null,
    summarySource,
    description: typeof manual.description === 'string' ? manual.description : null,
    status,
    statusLabel: status,
    category,
    groupId: typeof manual.group === 'string' && manual.group !== '' ? manual.group : null,
    tags,
    pinned: manual.pinned === true,
    stack: scanned.stack,
    manualStack: manualStack ?? null,
    languages: scanned.languages,
    fileCount: scanned.fileCount,
    sizeBytes: scanned.sizeBytes,
    git: scanned.git ?? null,
    lastActivity: scanned.lastActivity ?? null,
    ageDays: scanned.ageDays ?? null,
    docs: scanned.docs,
    vault:
      vaultEntry === undefined
        ? null
        : {
            slug: vaultEntry.slug,
            dir: vaultEntry.dir,
            mainTitle: vaultEntry.main.title,
            mainFile: vaultEntry.main.file,
            noteCount: notes.length,
            notes,
            docCoverage: kinds.size,
            updated: vaultEntry.updated ?? null,
          },
    hasManual: Object.keys(manual).length > 0,
  }
}

/* ------------------------------------------------------------------ 插件 */

export const inject = ['webServer']

export function apply(ctx, config = {}) {
  const configRoot = typeof config.rootDir === 'string' ? config.rootDir.trim() : ''
  const configVault = typeof config.vaultDir === 'string' ? config.vaultDir.trim() : ''
  const storeFile = path.join(dataDirectory(), 'data.json')
  const chatsDir = path.join(dataDirectory(), 'chats')
  const kitDir = path.join(dataDirectory(), 'agent-kit')

  let settings = { rootDir: configRoot, vaultDir: configVault, extraProjects: [], prices: {} }
  let rootExists = false
  let store = { overrides: {}, created: {}, groups: [], order: [], settings: {} }
  let cache = null
  let cacheAt = 0
  let refreshing = null

  const warn = (message) => {
    try {
      if (typeof ctx.logger === 'function') ctx.logger('my-projects').warn(message)
    } catch {
      /* 日志不可用时静默 */
    }
  }

  ensureAgentKit({ kitDir, assetsDir: ASSETS_DIR, libDir: LIB_DIR, version: PLUGIN_VERSION, dataFile: storeFile }).catch((error) => {
    warn(`外部 Agent 命令行写入失败：${error instanceof Error ? error.message : String(error)}`)
  })

  function effectiveSettings() {
    const saved = store.settings ?? {}
    const rootDir = typeof saved.rootDir === 'string' ? saved.rootDir.trim() : settings.rootDir
    const vaultDir = typeof saved.vaultDir === 'string' ? saved.vaultDir.trim() : settings.vaultDir
    const extraProjects = Array.isArray(saved.extraProjects)
      ? saved.extraProjects.filter((entry) => typeof entry === 'string' && entry.trim() !== '')
      : settings.extraProjects
    const prices = typeof saved.prices === 'object' && saved.prices !== null ? saved.prices : {}
    return { rootDir, vaultDir, extraProjects, prices }
  }

  async function loadStore() {
    store = await readStore(storeFile)
    return store
  }

  async function refresh() {
    if (refreshing !== null) return refreshing
    refreshing = (async () => {
      await loadStore()
      const active = effectiveSettings()
      settings = active
      rootExists = false
      let dirs = []
      if (active.rootDir !== '') {
        const info = await stat(active.rootDir).catch(() => undefined)
        rootExists = info !== undefined && info.isDirectory()
        if (rootExists) dirs = await listProjectDirs(active.rootDir)
      }
      const seen = new Set(dirs.map((dir) => path.resolve(dir).toLowerCase()))
      for (const extra of active.extraProjects) {
        const resolved = path.resolve(extra)
        if (seen.has(resolved.toLowerCase())) continue
        const info = await stat(resolved).catch(() => undefined)
        if (info === undefined || !info.isDirectory()) continue
        seen.add(resolved.toLowerCase())
        dirs.push(resolved)
      }
      const vault = active.vaultDir === '' ? { ok: false, path: '', entries: [] } : await scanVault(active.vaultDir)
      const projects = []
      for (const dir of dirs) {
        try {
          const scanned = await scanProject(dir)
          const vaultEntry = matchEntry(vault.entries, scanned)
          projects.push(mergeProject(scanned, vaultEntry, store.overrides[scanned.name]))
        } catch (error) {
          warn(`扫描 ${dir} 失败：${error instanceof Error ? error.message : String(error)}`)
        }
      }

      projects.sort((left, right) => {
        const leftIndex = store.order.indexOf(left.name)
        const rightIndex = store.order.indexOf(right.name)
        if (leftIndex !== -1 && rightIndex !== -1) return leftIndex - rightIndex
        if (leftIndex !== -1) return -1
        if (rightIndex !== -1) return 1
        return (right.lastActivity ?? 0) - (left.lastActivity ?? 0)
      })

      const groupIds = new Set(store.groups.map((group) => group.id))
      for (const project of projects) {
        if (project.groupId !== null && !groupIds.has(project.groupId)) project.groupId = null
        const { plan, error } = await readPlan(project.path)
        project.tasks = plan === null ? null : { tasks: sortTasks(plan.tasks), summary: summarizePlan(plan), updatedAt: plan.updatedAt }
        if (error !== null) project.tasksError = error
      }
      const groups = store.groups.map((group) => ({
        id: group.id,
        name: group.name,
        count: projects.filter((project) => project.groupId === group.id).length,
      }))

      const counts = {
        total: projects.length,
        active: projects.filter((item) => item.status === 'active').length,
        paused: projects.filter((item) => item.status === 'paused').length,
        archived: projects.filter((item) => item.status === 'archived').length,
        linked: projects.filter((item) => item.vault !== null).length,
        documented: projects.filter((item) => item.vault !== null && item.vault.noteCount >= 3).length,
        grouped: projects.filter((item) => item.groupId !== null).length,
        planned: projects.filter((item) => item.tasks !== null).length,
        tasksDone: projects.reduce((sum, item) => sum + (item.tasks?.summary.done ?? 0), 0),
        tasksTotal: projects.reduce((sum, item) => sum + (item.tasks?.summary.total ?? 0), 0),
      }
      const categories = [...new Set(projects.map((item) => item.category))].sort((left, right) => left.localeCompare(right, 'zh-Hans-CN'))

      cache = {
        ok: true,
        root: active.rootDir,
        vault: { path: active.vaultDir === '' ? '' : path.join(active.vaultDir, 'projects'), ok: vault.ok, entries: vault.entries.length },
        setup: {
          needed: active.rootDir === '' || !rootExists,
          rootDir: active.rootDir,
          vaultDir: active.vaultDir,
          extraProjects: active.extraProjects,
          rootExists,
        },
        updatedAt: Date.now(),
        counts,
        categories,
        groups,
        projects,
      }
      cacheAt = Date.now()
      return cache
    })().finally(() => {
      refreshing = null
    })
    return refreshing
  }

  async function overview(force) {
    if (!force && cache !== null && Date.now() - cacheAt < CACHE_TTL_MS) return cache
    return refresh()
  }

  async function nextTask(projectName) {
    const project = await findProject(projectName)
    if (project === undefined || project === null) return null
    const { plan } = await readPlan(project.path)
    if (plan === null) return null
    const done = new Set(plan.tasks.filter((task) => task.status === 'done').map((task) => task.id))
    const task = plan.tasks.find((item) => item.status === 'todo' && item.deps.every((dep) => done.has(dep)))
    if (task === undefined) return null
    return {
      project: project.name,
      id: task.id,
      title: task.title,
      description: task.description,
      deps: task.deps,
      priority: task.priority,
      acceptance: task.acceptance,
    }
  }

  async function currentSettings() {
    await loadStore()
    const active = effectiveSettings()
    return {
      rootDir: active.rootDir,
      vaultDir: active.vaultDir,
      extraProjects: active.extraProjects,
      prices: active.prices,
      rootExists,
    }
  }

  async function saveSettings(body) {
    await loadStore()
    const nextRoot = typeof body.rootDir === 'string' ? body.rootDir.trim() : effectRoot()
    if (nextRoot !== '') {
      const info = await stat(nextRoot).catch(() => undefined)
      if (info === undefined || !info.isDirectory()) throw new Error('这个目录不存在，请重新选择')
    }
    const nextVault = typeof body.vaultDir === 'string' ? body.vaultDir.trim() : effectVault()
    if (nextVault !== '') {
      const info = await stat(nextVault).catch(() => undefined)
      if (info === undefined || !info.isDirectory()) throw new Error('知识库目录不存在，请重新选择')
    }
    const extraProjects = []
    if (Array.isArray(body.extraProjects)) {
      for (const raw of body.extraProjects) {
        const entry = typeof raw === 'string' ? raw.trim() : ''
        if (entry === '') continue
        const info = await stat(entry).catch(() => undefined)
        if (info === undefined || !info.isDirectory()) throw new Error(`项目文件夹不存在：${entry}`)
        if (!extraProjects.some((existing) => path.resolve(existing).toLowerCase() === path.resolve(entry).toLowerCase())) {
          extraProjects.push(entry)
        }
      }
    } else {
      extraProjects.push(...effectExtras())
    }
    store.settings = { rootDir: nextRoot, vaultDir: nextVault, extraProjects, prices: effectiveSettings().prices }
    await writeStore(storeFile, store)
    settings = store.settings
    cache = null
    return refresh()
  }

  async function savePrice(body) {
    await loadStore()
    const active = effectiveSettings()
    const provider = typeof body.provider === 'string' ? body.provider.trim() : ''
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (provider === '' || model === '') throw new Error('缺少模型信息')
    const input = Number(body.input)
    const output = Number(body.output)
    if (!Number.isFinite(input) || input < 0 || !Number.isFinite(output) || output < 0) {
      throw new Error('单价必须是非负数字')
    }
    const prices = { ...active.prices, [`${provider}/${model}`]: { input, output, currency: '¥' } }
    store.settings = { ...active, prices }
    await writeStore(storeFile, store)
    settings = store.settings
    return prices
  }

  function effectRoot() {
    const active = effectiveSettings()
    return active.rootDir
  }

  function effectVault() {
    return effectiveSettings().vaultDir
  }

  function effectExtras() {
    return effectiveSettings().extraProjects
  }

  async function pickDirectory() {
    const controller = ctx.get('directoryPickerController')
    if (controller === undefined || controller === null || typeof controller.pick !== 'function') {
      throw new Error('当前环境不支持目录选择，请手动输入完整路径')
    }
    const picked = await controller.pick(new AbortController().signal)
    return { path: typeof picked === 'string' && picked !== '' ? picked : null }
  }

  async function directoryRoots() {
    if (process.platform !== 'win32') return [{ name: '/', path: '/' }]
    const roots = []
    for (let code = 65; code <= 90; code += 1) {
      const drive = String.fromCharCode(code)
      const target = `${drive}:\\`
      const info = await stat(target).catch(() => undefined)
      if (info !== undefined && info.isDirectory()) roots.push({ name: `${drive}:`, path: target })
    }
    return roots
  }

  async function detectVaults() {
    const candidates = []
    if (process.platform === 'win32' && process.env.APPDATA) {
      candidates.push(path.join(process.env.APPDATA, 'obsidian', 'obsidian.json'))
    } else if (process.platform === 'darwin') {
      candidates.push(path.join(os.homedir(), 'Library', 'Application Support', 'obsidian', 'obsidian.json'))
    } else {
      candidates.push(path.join(os.homedir(), '.config', 'obsidian', 'obsidian.json'))
    }
    for (const file of candidates) {
      try {
        const text = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
        const parsed = JSON.parse(text)
        const vaults = Object.values(parsed?.vaults ?? {})
        const found = []
        for (const vault of vaults) {
          if (typeof vault?.path !== 'string') continue
          const info = await stat(vault.path).catch(() => undefined)
          if (info === undefined || !info.isDirectory()) continue
          found.push({ path: vault.path, name: path.basename(vault.path), open: vault.open === true })
        }
        return found
      } catch {
        /* 尝试下一个位置 */
      }
    }
    return []
  }

  async function saveVaultDir(vaultDir) {
    await loadStore()
    const active = effectiveSettings()
    const next = typeof vaultDir === 'string' ? vaultDir.trim() : ''
    if (next !== '') {
      const info = await stat(next).catch(() => undefined)
      if (info === undefined || !info.isDirectory()) throw new Error('知识库目录不存在')
    }
    store.settings = { rootDir: active.rootDir, vaultDir: next, extraProjects: active.extraProjects }
    await writeStore(storeFile, store)
    settings = store.settings
    cache = null
    await refresh()
    return next
  }

  async function findProject(name) {
    const data = await overview(false)
    return data.projects.find((item) => item.name === name)
  }

  const pendingQuestions = new Map()
  const QUESTION_TIMEOUT_MS = 10 * 60 * 1000
  let catalogCache = null
  let catalogAt = 0

  async function modelCatalog(force = false) {
    if (!force && catalogCache !== null && Date.now() - catalogAt < 60000) return catalogCache
    const llm = ctx.get('llm')
    const current = (() => {
      try {
        return ctx.get('agentDefaultModel')?.currentSelection?.() ?? null
      } catch {
        return null
      }
    })()
    const models = []
    if (llm !== undefined && llm !== null && typeof llm.listProviders === 'function') {
      let providers = []
      try {
        providers = await llm.listProviders()
      } catch {
        providers = []
      }
      for (const provider of providers) {
        let list = []
        try {
          list = await llm.listModels(provider.id)
        } catch {
          list = []
        }
        for (const model of list) {
          models.push({
            provider: provider.id,
            providerName: provider.name,
            model: model.id,
            label: model.name,
            badge: typeof model.badge?.text === 'string' ? model.badge.text : null,
          })
        }
      }
    }
    if (current !== null && current !== undefined && !models.some((item) => item.provider === current.provider && item.model === current.model)) {
      models.unshift({ provider: current.provider, providerName: current.provider, model: current.model, label: current.model, badge: null })
    }
    catalogCache = { current, models }
    catalogAt = Date.now()
    return catalogCache
  }

  function askStructured(questions, onEvent, signal) {
    const questionId = randomUUID()
    onEvent({ type: 'question', questionId, questions })
    return new Promise((resolve) => {
      const finish = (values, timeout = false) => {
        const entry = pendingQuestions.get(questionId)
        if (entry === undefined) return
        pendingQuestions.delete(questionId)
        clearTimeout(entry.timer)
        resolve({ values: values ?? {}, timeout })
      }
      const timer = setTimeout(() => finish({}, true), QUESTION_TIMEOUT_MS)
      pendingQuestions.set(questionId, { finish, timer })
      signal?.addEventListener?.('abort', () => finish({}, true), { once: true })
    })
  }

  const chatRunner = createChatRunner({
    getLlm: () => {
      try {
        return ctx.get('llm')
      } catch {
        return undefined
      }
    },
    getModel: () => {
      try {
        return ctx.get('agentDefaultModel')?.currentSelection?.()
      } catch {
        return undefined
      }
    },
    getRootDir: () => effectiveSettings().rootDir,
    getVaultDir: () => effectiveSettings().vaultDir,
    detectVaults,
    saveVaultDir,
    askUser: askStructured,
    findProjectByName: async (name) => {
      if (name === '__all__') {
        const data = await overview(false)
        return data.projects.map((project) => project.name).join('、')
      }
      return findProject(name)
    },
  })

  async function updateTask(body) {
    const project = await findProject(typeof body.project === 'string' ? body.project : '')
    if (project === undefined) throw new Error('没有这个项目')
    const saved = await mutatePlan(project.path, (plan) => {
      const task = plan.tasks.find((item) => item.id === body.id)
      if (task === undefined) throw new Error('没有这个任务')
      if (['todo', 'doing', 'blocked', 'done'].includes(body.status)) {
        if (body.status === 'done') {
          const pending = task.deps.filter((dep) => plan.tasks.find((item) => item.id === dep)?.status !== 'done')
          if (pending.length > 0) throw new Error(`前置任务未完成：${pending.join('、')}`)
        }
        task.status = body.status
      }
      if (typeof body.note === 'string' && body.note.trim() !== '') {
        task.notes.push({ at: new Date().toISOString(), text: body.note.trim() })
      }
      task.updatedAt = new Date().toISOString()
      return plan
    })
    project.tasks = { tasks: sortTasks(saved.tasks), summary: summarizePlan(saved), updatedAt: saved.updatedAt }
    return { project: project.name, tasks: project.tasks }
  }

  async function syncPlan(body) {
    const project = await findProject(typeof body.project === 'string' ? body.project : '')
    if (project === undefined) throw new Error('没有这个项目')
    const { plan } = await readPlan(project.path)
    if (plan === null) throw new Error('项目还没有任务规划')
    const result = await installProtocol(project.path, project.name, plan)
    return { project: project.name, written: result.written }
  }

  async function initPlan(body) {
    const project = await findProject(typeof body.project === 'string' ? body.project : '')
    if (project === undefined) throw new Error('没有这个项目')
    if (!Array.isArray(body.tasks) || body.tasks.length === 0) throw new Error('任务列表为空')
    const plan = normalizePlan({ project: project.name, tasks: body.tasks })
    const problems = validatePlan(plan)
    if (problems.length > 0) throw new Error(problems.join('；'))
    const result = await installProtocol(project.path, project.name, plan)
    project.tasks = { tasks: sortTasks(result.plan.tasks), summary: summarizePlan(result.plan), updatedAt: result.plan.updatedAt }
    return { project: project.name, tasks: project.tasks, written: result.written }
  }

  async function streamChat(request, response, body) {
    response.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })
    const write = (event) => {
      if (response.writableEnded) return
      response.write(`data: ${JSON.stringify(event)}\n\n`)
    }
    const abort = new AbortController()
    response.on('close', () => abort.abort())
    const projectName = typeof body.project === 'string' && body.project !== '' ? body.project : null
    const project = projectName === null ? undefined : await findProject(projectName)
    const history = Array.isArray(body.messages)
      ? body.messages
          .filter((message) => typeof message === 'object' && message !== null && typeof message.text === 'string')
          .map((message) => ({ role: message.role === 'assistant' ? 'assistant' : 'user', text: message.text }))
      : []

    try {
      write({ type: 'start' })
      const result = await chatRunner({
        projectName: project?.name,
        projectDir: project?.path,
        vaultSummary: project?.summary ?? undefined,
        history,
        selection: typeof body.model === 'object' && body.model !== null && typeof body.model.provider === 'string' && typeof body.model.model === 'string'
          ? { provider: body.model.provider, model: body.model.model, ...(typeof body.model.reasoningEffort === 'string' ? { reasoningEffort: body.model.reasoningEffort } : {}) }
          : undefined,
        onEvent: (event) => write(event),
        signal: abort.signal,
      })
      if (result.failure !== undefined) {
        write({ type: 'failed', reason: result.failure.reason, writes: result.writes ?? [], asked: result.asked ?? [], usage: result.usage ?? null })
      } else {
        write({ type: 'done', say: result.say, actions: result.actions, writes: result.writes ?? [], asked: result.asked ?? [], usage: result.usage ?? null })
      }
      const logMessages = [...history, { role: 'assistant', text: result.say, asks: result.asked ?? [], usage: result.usage ?? null }].filter(
        (message) => typeof message.text === 'string' && message.text.trim() !== '',
      )
      await appendChatLog(chatsDir, project?.name ?? null, logMessages).catch(() => undefined)
    } catch (error) {
      write({ type: 'error', message: error instanceof Error ? error.message : '对话失败，请重试' })
    } finally {
      if (!response.writableEnded) response.end()
    }
  }

  async function saveProject(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (name === '') throw new Error('缺少项目名称')
    const patch = typeof body.patch === 'object' && body.patch !== null ? body.patch : {}
    const allowed = ['title', 'version', 'summary', 'description', 'status', 'category', 'tags', 'stack', 'pinned']
    const next = { ...(store.overrides[name] ?? {}) }
    for (const key of allowed) {
      if (!(key in patch)) continue
      const value = patch[key]
      if (value === null) {
        delete next[key]
        continue
      }
      if (key === 'stack' || key === 'tags') {
        if (Array.isArray(value)) next[key] = value.map((item) => String(item).trim()).filter((item) => item !== '')
        continue
      }
      if (key === 'pinned') {
        next[key] = value === true
        continue
      }
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (trimmed === '') delete next[key]
        else next[key] = trimmed
      }
    }
    if (Object.keys(next).length === 0) delete store.overrides[name]
    else store.overrides[name] = next
    await writeStore(storeFile, store)
    cache = null
    const data = await refresh()
    return { project: data.projects.find((item) => item.name === name) ?? null }
  }

  async function newProject(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (name === '') throw new Error('请填写项目名称')
    await loadStore()
    const active = effectiveSettings()
    if (active.rootDir === '') throw new Error('先选择项目根目录，再新建项目')
    const result = await createProject({
      rootDir: active.rootDir,
      vaultDir: active.vaultDir,
      name,
      summary: typeof body.summary === 'string' ? body.summary : undefined,
      stack: body.stack,
      category: typeof body.category === 'string' ? body.category : undefined,
      makeVaultNote: body.makeVaultNote !== false,
    })
    store.created[result.slug] = { at: Date.now() }
    await writeStore(storeFile, store)
    cache = null
    const data = await refresh()
    return { created: result, overview: data }
  }

  async function persistAndRefresh() {
    await writeStore(storeFile, store)
    cache = null
    return refresh()
  }

  async function setOrder(body) {
    if (!Array.isArray(body.order)) throw new Error('排序数据必须是列表')
    const known = new Set((await overview(false)).projects.map((project) => project.name))
    const seen = new Set()
    const order = []
    for (const raw of body.order) {
      const name = typeof raw === 'string' ? raw.trim() : ''
      if (name === '' || !known.has(name) || seen.has(name)) continue
      seen.add(name)
      order.push(name)
    }
    for (const name of known) {
      if (!seen.has(name)) order.push(name)
    }
    store.order = order
    return persistAndRefresh()
  }

  function cleanGroupName(raw) {
    const name = typeof raw === 'string' ? raw.trim() : ''
    if (name === '') throw new Error('请填写分组名称')
    if (name.length > 24) throw new Error('分组名称最多 24 个字')
    return name
  }

  async function createGroup(body) {
    const name = cleanGroupName(body.name)
    if (store.groups.some((group) => group.name === name)) throw new Error('已有同名分组')
    store.groups.push({ id: randomUUID(), name })
    return persistAndRefresh()
  }

  async function renameGroup(body) {
    const id = typeof body.id === 'string' ? body.id : ''
    const group = store.groups.find((entry) => entry.id === id)
    if (group === undefined) throw new Error('没有这个分组')
    const name = cleanGroupName(body.name)
    if (store.groups.some((entry) => entry.id !== id && entry.name === name)) throw new Error('已有同名分组')
    group.name = name
    return persistAndRefresh()
  }

  async function deleteGroup(body) {
    const id = typeof body.id === 'string' ? body.id : ''
    const index = store.groups.findIndex((entry) => entry.id === id)
    if (index === -1) throw new Error('没有这个分组')
    store.groups.splice(index, 1)
    for (const [projectName, override] of Object.entries(store.overrides)) {
      if (override.group !== id) continue
      const next = { ...override }
      delete next.group
      if (Object.keys(next).length === 0) delete store.overrides[projectName]
      else store.overrides[projectName] = next
    }
    return persistAndRefresh()
  }

  async function moveToGroup(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const project = await findProject(name)
    if (project === undefined) throw new Error('没有这个项目')
    const groupId = typeof body.groupId === 'string' && body.groupId !== '' ? body.groupId : null
    if (groupId !== null && !store.groups.some((group) => group.id === groupId)) throw new Error('没有这个分组')
    const next = { ...(store.overrides[name] ?? {}) }
    if (groupId === null) delete next.group
    else next.group = groupId
    if (Object.keys(next).length === 0) delete store.overrides[name]
    else store.overrides[name] = next
    return persistAndRefresh()
  }

  function launchExternal(target) {
    const child =
      process.platform === 'win32'
        ? spawn('cmd', ['/c', 'start', '', target], { detached: true, stdio: 'ignore', windowsHide: true })
        : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [target], { detached: true, stdio: 'ignore' })
    child.unref()
  }

  function obsidianUrl(vaultDir, relativeFile) {
    const vault = path.basename(vaultDir)
    if (relativeFile === undefined) return `obsidian://open?vault=${encodeURIComponent(vault)}`
    const relative = relativeFile.replace(/\\/g, '/').replace(/\.md$/i, '').replace(/^\/+/, '')
    return `obsidian://open?vault=${encodeURIComponent(vault)}&file=${encodeURIComponent(relative)}`
  }

  async function openVaultNote(body) {
    await loadStore()
    const active = effectiveSettings()
    if (active.vaultDir === '') throw new Error('先设置 Obsidian 知识库目录')
    const vaultRoot = path.resolve(active.vaultDir)
    const file = typeof body.file === 'string' ? body.file.trim() : ''
    let url
    if (file === '') {
      url = obsidianUrl(active.vaultDir)
    } else {
      const target = path.resolve(file)
      if (!target.startsWith(vaultRoot + path.sep)) throw new Error('这个笔记不在知识库目录里')
      url = obsidianUrl(active.vaultDir, path.relative(vaultRoot, target))
    }
    launchExternal(url)
    return { ok: true, url }
  }

  async function openVaultFolder() {
    await loadStore()
    const active = effectiveSettings()
    if (active.vaultDir === '') throw new Error('先设置 Obsidian 知识库目录')
    const info = await stat(active.vaultDir).catch(() => undefined)
    if (info === undefined || !info.isDirectory()) throw new Error('知识库目录不存在')
    if (process.platform !== 'win32') throw new Error('当前系统不支持打开文件夹')
    const child = spawn('explorer.exe', [active.vaultDir], { detached: true, stdio: 'ignore' })
    child.unref()
    return { ok: true, path: active.vaultDir }
  }

  async function tasksVersion() {
    const data = await overview(false)
    const parts = []
    for (const project of data.projects) {
      if (project.tasks === null) continue
      const info = await stat(path.join(project.path, 'docs', 'plan', 'tasks.json')).catch(() => undefined)
      parts.push(`${project.name}:${info === undefined ? 0 : Math.round(info.mtimeMs)}:${info === undefined ? 0 : info.size}`)
    }
    return parts.join('|')
  }

  async function openProjectFolder(body) {
    const name = typeof body.name === 'string' ? body.name.trim() : ''
    const project = await findProject(name)
    if (project === undefined) throw new Error('没有这个项目')
    const info = await stat(project.path).catch(() => undefined)
    if (info === undefined || !info.isDirectory()) throw new Error('项目目录已不存在')
    if (process.platform !== 'win32') throw new Error('当前系统不支持打开文件夹')
    const child = spawn('explorer.exe', [project.path], { detached: true, stdio: 'ignore' })
    child.unref()
    return { ok: true, path: project.path }
  }

  async function projectReadme(projectName) {
    const project = await findProject(projectName)
    if (project === undefined) throw new Error('没有这个项目')
    for (const name of ['README.md', 'readme.md', 'Readme.md', 'README.MD']) {
      const target = path.join(project.path, name)
      const info = await stat(target).catch(() => undefined)
      if (info === undefined || !info.isFile()) continue
      if (info.size > 512 * 1024) throw new Error('README 超过 512 KB，无法预览')
      return { project: project.name, path: name, content: await readFile(target, 'utf8') }
    }
    throw new Error('项目没有 README.md')
  }

  async function serveProjectFile(projectName, relativePath, response) {
    const project = await findProject(projectName)
    if (project === undefined) {
      sendError(response, 404, '没有这个项目')
      return
    }
    const base = path.resolve(project.path)
    const target = path.resolve(base, relativePath)
    if (target !== base && !target.startsWith(base + path.sep)) {
      sendError(response, 403, '路径超出了项目目录')
      return
    }
    const info = await stat(target).catch(() => undefined)
    if (info === undefined || !info.isFile()) {
      sendError(response, 404, '文件不存在')
      return
    }
    if (info.size > 16 * 1024 * 1024) {
      sendError(response, 413, '文件太大')
      return
    }
    const type = MEDIA_TYPES.get(path.extname(target).toLowerCase()) ?? 'application/octet-stream'
    const bytes = await readFile(target)
    response.writeHead(200, {
      'content-type': type,
      'content-length': String(bytes.length),
      'cache-control': 'no-store',
    })
    response.end(bytes)
  }

  function admissionRejection(request) {
    const connection = ctx.get('connection')
    if (connection === undefined || connection === null) return 403
    // Older DSH enforces admission through connection.requestRejection; newer DSH
    // authorizes the route from auth: 'required' before this handler is called.
    if (typeof connection.requestRejection !== 'function') return undefined
    try {
      return connection.requestRejection({ headers: request.headers })
    } catch {
      return 403
    }
  }

  async function serveVendor(request, response) {
    if (!isTrustedRequest(request)) {
      sendError(response, 403, '仅允许本机访问')
      return
    }
    const rejection = admissionRejection(request)
    if (rejection !== undefined) {
      sendError(response, rejection, rejection === 401 ? '登录已失效，请刷新页面' : '访问校验未通过')
      return
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    const name = url.pathname.slice(VENDOR_PREFIX.length).replace(/^\/+/, '')
    const type = VENDOR_FILES.get(name)
    if (type === undefined) {
      sendError(response, 404, '没有这个资源')
      return
    }
    try {
      const bytes = await readFile(path.join(VENDOR_DIR, name))
      response.writeHead(200, {
        'content-type': type,
        'content-length': String(bytes.length),
        'cache-control': 'public, max-age=86400',
      })
      response.end(bytes)
    } catch {
      sendError(response, 404, '没有这个资源')
    }
  }

  const handler = async (request, response) => {
    if (!isTrustedRequest(request)) {
      sendError(response, 403, '仅允许本机访问')
      return
    }
    const rejection = admissionRejection(request)
    if (rejection !== undefined) {
      sendError(response, rejection, rejection === 401 ? '登录已失效，请刷新页面' : '访问校验未通过')
      return
    }
    const url = new URL(request.url ?? '/', 'http://localhost')
    const action = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\/+/, '')
    try {
      if (action === 'overview' || action === '') {
        if (request.method !== 'GET' && request.method !== 'HEAD') return sendError(response, 405, '只支持 GET')
        const force = url.searchParams.get('refresh') === '1'
        return sendJson(response, 200, await overview(force))
      }
      if (action === 'refresh') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        return sendJson(response, 200, await refresh())
      }
      if (action === 'project/save') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await saveProject(body)) })
      }
      if (action === 'project/create') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await newProject(body)) })
      }
      if (action === 'order') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await setOrder(body)) })
      }
      if (action === 'group/create') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await createGroup(body)) })
      }
      if (action === 'group/rename') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await renameGroup(body)) })
      }
      if (action === 'group/delete') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await deleteGroup(body)) })
      }
      if (action === 'project/group') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await moveToGroup(body)) })
      }
      if (action === 'settings') {
        if (request.method === 'GET') {
          return sendJson(response, 200, { ok: true, settings: await currentSettings() })
        }
        if (request.method !== 'POST') return sendError(response, 405, '只支持 GET 或 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, overview: await saveSettings(body) })
      }
      if (action === 'settings/pick') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await pickDirectory()) })
      }
      if (action === 'settings/roots') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        return sendJson(response, 200, { ok: true, roots: await directoryRoots() })
      }
      if (action === 'settings/list') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        const controller = ctx.get('directoryPickerController')
        if (controller === undefined || controller === null || typeof controller.list !== 'function') {
          throw new Error('当前环境不支持目录浏览，请手动输入完整路径')
        }
        const abort = new AbortController()
        response.on('close', () => abort.abort())
        const target = url.searchParams.get('path')
        const listing = await controller.list(target === null || target === '' ? undefined : target, abort.signal)
        return sendJson(response, 200, { ok: true, ...listing })
      }
      if (action === 'settings/create-dir') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        const controller = ctx.get('directoryPickerController')
        if (controller === undefined || controller === null || typeof controller.createDirectory !== 'function') {
          throw new Error('当前环境不支持新建文件夹')
        }
        const created = await controller.createDirectory(String(body.path ?? ''), String(body.name ?? ''))
        return sendJson(response, 200, { ok: true, path: created })
      }
      if (action === 'obsidian/vaults') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        return sendJson(response, 200, { ok: true, vaults: await detectVaults() })
      }
      if (action === 'models') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        return sendJson(response, 200, { ok: true, ...(await modelCatalog(url.searchParams.get('refresh') === '1')) })
      }
      if (action === 'agent-skills') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        return sendJson(response, 200, {
          ok: true,
          version: PLUGIN_VERSION,
          kitDir,
          dataFile: storeFile,
          agents: await agentSkillStatus({ currentVersion: PLUGIN_VERSION }),
        })
      }
      if (action === 'agent-skills/install') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        const requested = body.agent === 'all' ? AGENT_TARGETS.map((target) => target.id) : [typeof body.agent === 'string' ? body.agent : '']
        const valid = AGENT_TARGETS.map((target) => target.id)
        if (requested.some((id) => !valid.includes(id))) return sendError(response, 400, '没有这个 Agent')
        await ensureAgentKit({ kitDir, assetsDir: ASSETS_DIR, libDir: LIB_DIR, version: PLUGIN_VERSION, dataFile: storeFile })
        const agents = await installAgentSkills({ targetIds: requested, version: PLUGIN_VERSION, assetsDir: ASSETS_DIR })
        return sendJson(response, 200, { ok: true, version: PLUGIN_VERSION, kitDir, dataFile: storeFile, agents })
      }
      if (action === 'settings/price') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, prices: await savePrice(body) })
      }
      if (action === 'project/open') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, await openProjectFolder(body))
      }
      if (action === 'project/note/open') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, await openVaultNote(body))
      }
      if (action === 'project/vault/folder') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        await readJsonBody(request)
        return sendJson(response, 200, await openVaultFolder())
      }
      if (action === 'tasks/version') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        return sendJson(response, 200, { ok: true, version: await tasksVersion() })
      }
      if (action === 'project/readme') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        return sendJson(response, 200, { ok: true, ...(await projectReadme(url.searchParams.get('project') ?? '')) })
      }
      if (action === 'project/file') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        await serveProjectFile(url.searchParams.get('project') ?? '', url.searchParams.get('path') ?? '', response)
        return undefined
      }
      if (action === 'chat') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        await streamChat(request, response, body)
        return undefined
      }
      if (action === 'chat/log') {
        if (request.method !== 'GET') return sendError(response, 405, '只支持 GET')
        const project = url.searchParams.get('project')
        return sendJson(response, 200, { ok: true, messages: await readChatLog(chatsDir, project === null || project === '' ? null : project) })
      }
      if (action === 'chat/answer') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        const entry = pendingQuestions.get(String(body.questionId ?? ''))
        if (entry === undefined) throw new Error('这个问题已超时或已经回答，请重新发起')
        entry.finish(typeof body.answers === 'object' && body.answers !== null ? body.answers : {})
        return sendJson(response, 200, { ok: true })
      }
      if (action === 'task/update') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await updateTask(body)) })
      }
      if (action === 'plan/sync') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await syncPlan(body)) })
      }
      if (action === 'plan/init') {
        if (request.method !== 'POST') return sendError(response, 405, '只支持 POST')
        const body = await readJsonBody(request)
        return sendJson(response, 200, { ok: true, ...(await initPlan(body)) })
      }
      if (action === 'project') {
        const name = url.searchParams.get('name') ?? ''
        const project = await findProject(name)
        if (project === undefined) return sendError(response, 404, '没有这个项目')
        return sendJson(response, 200, { ok: true, project })
      }
      return sendError(response, 404, '未知操作')
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return sendError(response, 400, message)
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, auth: 'required', handler }), 'my-projects: /my-projects/api')
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: VENDOR_PREFIX,
        auth: 'required',
        handler: (request, response) => serveVendor(request, response),
      }),
    'my-projects: /my-projects/vendor',
  )

  const tools = createTools({
    overview,
    findProject: async (name) => (await findProject(name)) ?? null,
    nextTask,
    updateTask,
    createProject: newProject,
    initPlan,
  })
  ctx.inject(['tools'], (scope) => {
    for (const definition of tools) {
      scope.effect(() => scope.tools.register(definition), `my-projects: tool ${definition.name}`)
    }
  })
  registerSkill(ctx)
}
