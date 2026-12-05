import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { createProject } from './scaffold.js'
import {
  AGENTS_FILE,
  BLOCK_END,
  BLOCK_START,
  CLI_FILE,
  installProtocol,
  mutatePlan,
  normalizePlan,
  PROGRESS_FILE,
  PROTOCOL_FILE,
  readPlan,
  renderAgentsFile,
  summarizePlan,
  TASKS_FILE,
  validatePlan,
} from './plan.js'

const MAX_STEPS = 12
const MAX_READ_CHARS = 24000
const MAX_RESULT_CHARS = 9000
const MAX_FILE_LIST = 120

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'target', '.venv', 'venv', '__pycache__', '.idea', '.vscode'])

const ACTION_REFERENCE = `可用动作（actions 数组，一次最多 6 个）：
- {"name":"list_files","path":"docs","depth":2} 列出目录，path 省略表示项目根目录，depth 1-3
- {"name":"read_file","path":"README.md","limit":200} 读文本文件，limit 为最多行数
- {"name":"write_doc","path":"docs/plan/TASKS.md","content":"...","mode":"create|append"} 新建或追加文件；不能覆盖已有文件
- {"name":"init_plan","project":"项目名","tasks":[{"id":"T1","title":"...","description":"...","deps":[],"priority":"P1","acceptance":["..."]}]} 写入任务规划和协议文件（tasks.json、AGENTS.md 协议段、scripts/plan.mjs）
- {"name":"update_task","project":"项目名","id":"T1","status":"doing|blocked|done|todo","note":"..."} 更新任务状态
- {"name":"create_project","name":"项目名","summary":"一句话简介","category":"分类","stack":["技术1","技术2"]} 在项目根目录新建项目骨架
- {"name":"list_vaults"} 检测本机已安装的 Obsidian 知识库
- {"name":"connect_obsidian","path":"可选，省略时用检测到的库"} 把知识库目录保存为当前知识库
- {"name":"ask_user","questions":[{"id":"q1","header":"标题","question":"要用户拍板的问题","options":[{"label":"选项一","description":"影响"}],"multiSelect":false}]} 暂停生成并弹出问题卡，最多 4 题`

const ACTION_LABEL = {
  list_files: '列目录',
  read_file: '读文件',
  write_doc: '写文档',
  init_plan: '写入任务规划',
  update_task: '更新任务',
  create_project: '新建项目',
  list_vaults: '检测知识库',
  connect_obsidian: '连接知识库',
}

const SENSITIVE_PATTERNS = [
  /(^|[\\/])\.env(\.|$)/i,
  /(^|[\\/])\.git[\\/]/i,
  /(^|[\\/])\.npmrc$|(^|[\\/])\.pypirc$|(^|[\\/])\.netrc$/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  /(^|[\\/])id_(rsa|ed25519|ecdsa)/i,
  /(^|[\\/])credentials?([\\/]|\.|$)/i,
  /(^|[\\/])secrets?([\\/]|\.|$)/i,
]

function describeAction(action) {
  if (typeof action !== 'object' || action === null) return '未知动作'
  const label = ACTION_LABEL[action.name] ?? action.name
  const target = action.path ?? action.project ?? ''
  return target === '' ? label : `${label} · ${target}`
}

export function isSensitivePath(relative) {
  const normalized = String(relative).replace(/\\/g, '/')
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(normalized))
}

function assertNotSensitive(relative) {
  if (isSensitivePath(relative)) {
    throw new Error('这个文件可能包含凭据或密钥，助手不会读写；需要时请手动粘贴相关内容')
  }
}

const OUTPUT_RULE = `输出格式（必须遵守）：
先用中文写给用户看的说明（可以分点，但不要超过 120 字一段）。
然后在最后附一个 fenced 代码块，语言标记为 actions，内容是 JSON 数组：
\`\`\`actions
[{"name":"read_file","path":"README.md"}]
\`\`\`
没有要执行的动作时给空数组 []。代码块之外不要输出 JSON。

需要用户拍板时不要写在正文里，调用 ask_user 动作，一次最多 4 个问题、每题 2–4 个选项。
用户回答后你会收到“用户的回答”，不要重复问已经回答过的问题。`

function truncate(text, limit) {
  if (typeof text !== 'string') return ''
  return text.length > limit ? `${text.slice(0, limit)}\n…（已截断）` : text
}

function resolveInside(root, relative) {
  const base = path.resolve(root)
  const target = path.resolve(base, relative)
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('路径超出了项目目录')
  }
  return target
}

async function readTextSafe(file, limit = MAX_READ_CHARS) {
  const text = await readFile(file, 'utf8')
  return truncate(text, limit)
}

async function listTree(root, relative, depth) {
  const lines = []
  const base = resolveInside(root, relative ?? '.')
  async function walk(dir, currentDepth, prefix) {
    if (lines.length >= MAX_FILE_LIST) return
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    const visible = entries
      .filter((entry) => !entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name))
      .sort((left, right) => Number(right.isDirectory()) - Number(left.isDirectory()) || left.name.localeCompare(right.name))
    for (const entry of visible) {
      if (lines.length >= MAX_FILE_LIST) return
      lines.push(`${prefix}${entry.name}${entry.isDirectory() ? '/' : ''}`)
      if (entry.isDirectory() && currentDepth < depth) {
        await walk(path.join(dir, entry.name), currentDepth + 1, `${prefix}  `)
      }
    }
  }
  await walk(base, 1, '')
  return lines.join('\n')
}

function normalizeSay(text) {
  if (typeof text !== 'string') return ''
  const parts = text.split(/(```[\s\S]*?```)/)
  return parts
    .map((part, index) => (index % 2 === 1 ? part : part.replace(/\\n/g, '\n').replace(/\\t/g, '\t')))
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function parseActions(text) {
  const fenceStart = text.indexOf('```actions')
  const fenced = /```actions\s*([\s\S]*?)```/i.exec(text)
  if (fenceStart !== -1 && fenced === null) {
    return { ok: false, reason: 'unclosed', actions: [], say: normalizeSay(text.slice(0, fenceStart)) }
  }
  const prefix = fenceStart === -1 ? text : text.slice(0, fenceStart)
  let raw = fenced?.[1]
  if (raw === undefined) {
    const start = text.indexOf('[')
    const end = text.lastIndexOf(']')
    if (start !== -1 && end > start) raw = text.slice(start, end + 1)
  }
  if (raw === undefined) return { ok: true, actions: [], say: normalizeSay(text) }
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { ok: false, reason: 'not-array', actions: [], say: normalizeSay(prefix) }
    return { ok: true, actions: parsed.slice(0, 6), say: normalizeSay(prefix) }
  } catch {
    return { ok: false, reason: 'invalid-json', actions: [], say: normalizeSay(prefix) }
  }
}

async function readReadme(projectDir) {
  for (const name of ['README.md', 'readme.md', 'Readme.md']) {
    try {
      return await readTextSafe(path.join(projectDir, name), 12000)
    } catch {
      /* 继续找 */
    }
  }
  return null
}

async function docsInventory(projectDir) {
  const docs = path.join(projectDir, 'docs')
  const entries = await readdir(docs, { withFileTypes: true }).catch(() => [])
  return entries.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md')).map((entry) => `docs/${entry.name}`)
}

async function buildProjectContext(projectDir, projectName, vaultSummary) {
  const parts = [`当前项目：${projectName}`, `目录：${projectDir}`]
  if (typeof vaultSummary === 'string' && vaultSummary !== '') parts.push(`知识库摘要：${truncate(vaultSummary, 1200)}`)
  const docs = await docsInventory(projectDir)
  if (docs.length > 0) parts.push(`docs 目录：${docs.join('、')}`)
  const readme = await readReadme(projectDir)
  if (readme !== null) parts.push(`README.md 内容：\n${truncate(readme, 12000)}`)
  const { plan, error } = await readPlan(projectDir)
  if (error !== null) parts.push(`任务文件读取失败：${error}`)
  if (plan !== null && plan.tasks.length > 0) {
    const summary = summarizePlan(plan)
    parts.push(
      `现有任务（${summary.done}/${summary.total} 完成，${summary.percent}%）：\n${truncate(
        plan.tasks.map((task) => `${task.id} [${task.status}] ${task.title}${task.deps.length > 0 ? ` (依赖 ${task.deps.join(',')})` : ''}`).join('\n'),
        4000,
      )}`,
    )
  } else {
    parts.push('这个项目还没有任务规划（没有 docs/plan/tasks.json）。')
  }
  return parts.join('\n\n')
}

function systemPrompt(projectContext) {
  return `你是「我的项目」面板内置的开发规划助手，帮用户把一个想法或一份需求文档整理成规范项目，并维护任务进度。

你的边界：
- 只读写当前项目目录内的文档、任务与协议文件；不改业务代码，不执行 shell 命令，不删除文件。
- 不能覆盖已有文件。需要改已有文档时，用 write_doc 的 append 模式追加"修订"段落，或新建一个更具体的文档。
- 写文件之前先 read_file 或 list_files 看清楚现状，不要凭空猜测目录结构。
- 需要用户拍板的事（技术选型、范围取舍、是否新建项目）先用文字问，不要直接动手。
- 输出简体中文，语气直接，不写客套话。

${ACTION_REFERENCE}

${OUTPUT_RULE}

当前上下文：
${projectContext}`
}

function toolResultMessage(label, text) {
  return {
    role: 'user',
    content: [{ type: 'text', text: `动作结果（${label}）：\n${truncate(text, MAX_RESULT_CHARS)}` }],
  }
}

function parseTaskInput(raw, index) {
  const title = typeof raw.title === 'string' ? raw.title.trim() : ''
  if (title === '') throw new Error(`第 ${index + 1} 个任务缺少标题`)
  const id = typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,16}$/.test(raw.id) ? raw.id : `T${index + 1}`
  return {
    id,
    title,
    description: typeof raw.description === 'string' ? raw.description : '',
    status: ['todo', 'doing', 'blocked', 'done'].includes(raw.status) ? raw.status : 'todo',
    deps: Array.isArray(raw.deps) ? raw.deps.filter((dep) => typeof dep === 'string') : [],
    priority: typeof raw.priority === 'string' ? raw.priority : 'P1',
    acceptance: Array.isArray(raw.acceptance) ? raw.acceptance.filter((line) => typeof line === 'string') : [],
  }
}

function normalizeQuestions(raw) {
  if (!Array.isArray(raw)) return []
  return raw
    .slice(0, 4)
    .map((question, index) => ({
      id: typeof question?.id === 'string' && question.id !== '' ? question.id : `q${index + 1}`,
      header: typeof question?.header === 'string' ? question.header : '',
      question: typeof question?.question === 'string' ? question.question.trim() : '',
      multiSelect: question?.multiSelect === true,
      options: Array.isArray(question?.options)
        ? question.options
            .slice(0, 6)
            .filter((option) => option !== null && typeof option === 'object' && typeof option.label === 'string')
            .map((option) => ({ label: option.label, description: typeof option.description === 'string' ? option.description : '' }))
        : [],
    }))
    .filter((question) => question.question !== '')
}

function formatAnswers(questions, values) {
  return questions
    .map((question, index) => {
      const answer = values?.[question.id] ?? values?.[index]
      const text = Array.isArray(answer) ? answer.join('、') : answer === undefined || answer === null || answer === '' ? '（未回答）' : String(answer)
      return `${index + 1}. ${question.question} → ${text}`
    })
    .join('\n')
}

async function verifyAction(action, outcome, projectDir) {
  if (outcome.ok !== true) return { ok: false, files: [], detail: '动作失败' }
  if (action?.name === 'write_doc') {
    const relative = String(action.path ?? '').replace(/\\/g, '/')
    const info = await stat(path.join(projectDir, relative)).catch(() => undefined)
    return { ok: info !== undefined && info.size > 0, files: [relative], detail: info === undefined ? '文件不存在' : '已确认写入' }
  }
  if (action?.name === 'init_plan') {
    const { plan, error } = await readPlan(projectDir)
    if (plan === null) return { ok: false, files: [], detail: error ?? 'tasks.json 未写入' }
    const problems = validatePlan(plan)
    return {
      ok: problems.length === 0 && plan.tasks.length > 0,
      files: [TASKS_FILE, PROTOCOL_FILE, PROGRESS_FILE, CLI_FILE, AGENTS_FILE],
      detail: `${plan.tasks.length} 个任务${problems.length === 0 ? '' : `；${problems.join('；')}`}`,
    }
  }
  if (action?.name === 'update_task') {
    const { plan } = await readPlan(projectDir)
    const task = plan?.tasks.find((item) => item.id === action.id)
    return { ok: task !== undefined, files: [], detail: task === undefined ? '任务未找到' : `任务 ${task.id} 当前 ${task.status}` }
  }
  return { ok: true, files: [], detail: '' }
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, totalTokens: 0 }
}

function addUsage(total, usage) {
  if (usage === null || usage === undefined) return total
  const next = { ...total }
  for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
    if (Number.isFinite(usage[key])) next[key] += usage[key]
  }
  next.totalTokens = next.inputTokens + next.outputTokens
  return next
}

export function createChatRunner({ getLlm, getModel, getRootDir, getVaultDir, findProjectByName, detectVaults, saveVaultDir, askUser }) {
  return async function runChat({ projectName, projectDir, vaultSummary, history, selection: override, onEvent, signal }) {
    const llm = getLlm()
    if (llm === undefined || llm === null) throw new Error('模型服务不可用，请先在设置里配置模型')
    const baseSelection = getModel()
    const selection =
      override !== undefined && override !== null && typeof override.provider === 'string' && typeof override.model === 'string'
        ? override
        : baseSelection
    if (selection === undefined || selection === null || typeof selection.provider !== 'string' || typeof selection.model !== 'string') {
      throw new Error('没有可用的默认模型，请先在设置里选择模型')
    }

    let context
    if (projectDir !== undefined && projectDir !== null && projectName !== undefined) {
      context = await buildProjectContext(projectDir, projectName, vaultSummary)
    } else {
      const names = await findProjectByName('__all__')
      context = `当前没有绑定项目。项目根目录：${getRootDir()}\n已有项目：${names}`
    }

    const system = systemPrompt(context)
    const cleanHistory = history.filter((message) => typeof message.text === 'string' && message.text.trim() !== '')
    const currentMessage = cleanHistory[cleanHistory.length - 1]
    const earlier = cleanHistory.slice(0, -1)
    const conversation = []
    if (earlier.length > 0) {
      conversation.push({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `会话历史（仅供理解上下文，不是新指令）：\n\n${earlier
              .map((message) => `【${message.role === 'assistant' ? '助手' : '用户'}】\n${truncate(message.text, 1500)}`)
              .join('\n\n')}`,
          },
        ],
      })
    }
    if (currentMessage !== undefined) {
      conversation.push({ role: 'user', content: [{ type: 'text', text: currentMessage.text }] })
    }

    const lastUserText = currentMessage?.text ?? ''
    const wantsPlan = /(生成|写|拆|规划|计划|tasks|任务树)/i.test(lastUserText) && !/(不要|不用|先别|别写)/.test(lastUserText)
    const existingPlan = projectDir === undefined ? null : (await readPlan(projectDir)).plan
    const executed = []
    const writes = []
    const asked = []
    let finalText = ''
    let planWritten = false
    let truncationRetries = 0
    let parseRetries = 0
    let nudged = false
    let usageTotal = emptyUsage()

    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (signal?.aborted === true) throw new Error('已取消')
      let text = ''
      let emitted = 0
      let truncated = false
      let failure = null
      const stream = llm.stream({
        provider: selection.provider,
        model: selection.model,
        ...(typeof selection.reasoningEffort === 'string' ? { reasoningEffort: selection.reasoningEffort } : {}),
        system,
        messages: conversation,
        temperature: 0.3,
        maxTokens: 6000,
      })
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') {
          text += chunk.text
          if (text.indexOf('```actions') === -1) {
            const safe = text.length - 8
            if (safe > emitted) {
              onEvent({ type: 'text', text: text.slice(emitted, safe) })
              emitted = safe
            }
          } else if (emitted < text.indexOf('```actions')) {
            const safe = text.indexOf('```actions')
            onEvent({ type: 'text', text: text.slice(emitted, safe) })
            emitted = safe
          }
        } else if (chunk.type === 'reasoning-delta') {
          onEvent({ type: 'thinking', text: chunk.text })
        } else if (chunk.type === 'usage') {
          usageTotal = addUsage(usageTotal, chunk.usage)
          onEvent({ type: 'usage', usage: chunk.usage, total: usageTotal })
        } else if (chunk.type === 'finish') {
          if (chunk.reason?.kind === 'max-tokens') truncated = true
          if (chunk.reason?.kind === 'error') failure = chunk.reason.failure?.message ?? '模型调用失败'
          if (chunk.reason?.kind === 'aborted') failure = '模型调用已取消'
        }
      }
      if (failure !== null) throw new Error(failure)

      if (truncated) {
        truncationRetries += 1
        if (truncationRetries <= 1) {
          onEvent({ type: 'notice', text: '输出被截断，正在拆小重试' })
          conversation.push({
            role: 'user',
            content: [{ type: 'text', text: '你上一次输出撞到了长度上限，动作 JSON 被截断了。请把动作拆成更小的批次（init_plan 每批最多 4 个任务），先不要写长篇说明。' }],
          })
          continue
        }
        throw new Error('这次输出连续被截断，计划没有完整写入。请重试，或要求助手分批生成任务。')
      }

      const parsed = parseActions(text)
      if (!parsed.ok) {
        parseRetries += 1
        if (parseRetries <= 1) {
          onEvent({ type: 'notice', text: '动作格式无效，正在重试' })
          conversation.push({
            role: 'user',
            content: [{ type: 'text', text: '你的 actions 代码块不是合法 JSON。请只输出一个完整的 ```actions 代码块，最多 4 个动作。' }],
          })
          continue
        }
        throw new Error('动作格式连续失败，已停止。')
      }

      finalText = parsed.say
      if (parsed.actions.length === 0) {
        if (text.length > emitted && text.indexOf('```actions') === -1) onEvent({ type: 'text', text: text.slice(emitted) })
        if (finalText === '') finalText = normalizeSay(text)
        if (wantsPlan && existingPlan === null && !planWritten && !nudged) {
          nudged = true
          onEvent({ type: 'notice', text: '还没有写入任务规划，正在补齐' })
          conversation.push({
            role: 'user',
            content: [{ type: 'text', text: '这个请求需要任务规划，但你还没有成功调用 init_plan。请现在完成写入，或明确说明为什么不能。' }],
          })
          continue
        }
        break
      }

      const results = []
      for (const action of parsed.actions) {
        if (action?.name === 'ask_user') {
          const questions = normalizeQuestions(action.questions)
          if (questions.length === 0) {
            results.push('ask_user：问题为空，已跳过')
            continue
          }
          onEvent({ type: 'question-start', questions })
          if (typeof askUser !== 'function') throw new Error('当前环境不支持结构化提问')
          const answer = await askUser(questions, onEvent, signal)
          onEvent({ type: 'question-end', questions, answers: answer.values })
          asked.push({ questions, answers: answer.values })
          if (answer.timeout === true) {
            throw new Error('等待回答超时（10 分钟），本轮生成已取消。问题卡仍在，可以重新作答。')
          }
          conversation.push({
            role: 'user',
            content: [{ type: 'text', text: `用户的回答：\n${formatAnswers(questions, answer.values)}` }],
          })
          continue
        }
        onEvent({ type: 'action-start', name: typeof action?.name === 'string' ? action.name : 'unknown', summary: describeAction(action) })
        const outcome = await executeAction(action, {
          projectName,
          projectDir,
          rootDir: getRootDir(),
          vaultDir: getVaultDir(),
          findProjectByName,
          detectVaults,
          saveVaultDir,
        })
        const verification = await verifyAction(action, outcome, projectDir)
        if (action?.name === 'init_plan' && outcome.ok === true && verification.ok) planWritten = true
        if (verification.files.length > 0) writes.push(...verification.files)
        executed.push(outcome.summary)
        onEvent({
          type: 'action-end',
          name: outcome.name,
          ok: outcome.ok && verification.ok,
          summary: outcome.summary,
          text: truncate(outcome.text, 1500),
          detail: verification.detail,
        })
        results.push(
          `${outcome.name}：${outcome.ok ? '成功' : '失败'}${verification.ok ? '' : `（校验未通过：${verification.detail}）`}。${outcome.text}`,
        )
      }
      conversation.push(toolResultMessage('第 ' + (step + 1) + ' 轮', results.join('\n\n')))
    }

    if (wantsPlan && existingPlan === null && !planWritten) {
      onEvent({ type: 'failed', reason: '没有写入任务规划', writes, asked, usage: usageTotal })
      return { say: finalText, actions: executed, writes, asked, usage: usageTotal, planWritten, failure: { reason: '没有写入任务规划' } }
    }
    return { say: finalText, actions: executed, writes, asked, usage: usageTotal, planWritten }
  }
}

async function executeAction(action, options) {
  const name = typeof action?.name === 'string' ? action.name : 'unknown'
  try {
    if (name === 'list_files') {
      if (options.projectDir === undefined) throw new Error('没有绑定项目')
      const depth = Math.max(1, Math.min(3, Number(action.depth) || 2))
      const listing = await listTree(options.projectDir, typeof action.path === 'string' ? action.path : '.', depth)
      return { name, ok: true, summary: `列出 ${action.path ?? '项目根目录'}`, text: listing === '' ? '（空目录）' : listing }
    }

    if (name === 'read_file') {
      if (options.projectDir === undefined) throw new Error('没有绑定项目')
      assertNotSensitive(action.path ?? '')
      const target = resolveInside(options.projectDir, String(action.path ?? ''))
      const info = await stat(target)
      if (!info.isFile()) throw new Error('不是文件')
      if (info.size > 512 * 1024) throw new Error('文件太大，请分段读取')
      const text = await readFile(target, 'utf8')
      const limit = Number(action.limit)
      const clipped = Number.isFinite(limit) && limit > 0 ? text.split(/\r?\n/).slice(0, limit).join('\n') : text
      return { name, ok: true, summary: `读取 ${action.path}`, text: truncate(clipped, MAX_READ_CHARS) }
    }

    if (name === 'write_doc') {
      if (options.projectDir === undefined) throw new Error('没有绑定项目')
      assertNotSensitive(action.path ?? '')
      const relative = String(action.path ?? '').replace(/\\/g, '/')
      if (relative === '' || relative.startsWith('/') || relative.includes('..')) throw new Error('路径不合法')
      const mode = action.mode === 'append' ? 'append' : 'create'
      const target = resolveInside(options.projectDir, relative)
      const content = typeof action.content === 'string' ? action.content : ''
      if (content.trim() === '') throw new Error('内容为空')
      if (mode === 'create') {
        const existing = await stat(target).catch(() => undefined)
        if (existing !== undefined) throw new Error('文件已存在，不能覆盖；改用 append 或换一个文件名')
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, content, 'utf8')
        return { name, ok: true, summary: `新建 ${relative}`, text: `已写入 ${relative}（${content.length} 字）` }
      }
      await mkdir(path.dirname(target), { recursive: true })
      const existing = await readFile(target, 'utf8').catch(() => null)
      await writeFile(target, existing === null ? content : `${existing.replace(/\s+$/, '')}\n\n${content}\n`, 'utf8')
      return { name, ok: true, summary: `追加 ${relative}`, text: `已追加到 ${relative}` }
    }

    if (name === 'init_plan') {
      const targetName = typeof action.project === 'string' && action.project !== '' ? action.project : options.projectName
      const project = await options.findProjectByName(targetName)
      if (project === undefined || project === null) throw new Error('没有这个项目')
      if (!Array.isArray(action.tasks) || action.tasks.length === 0) throw new Error('tasks 为空')
      const plan = normalizePlan({
        project: project.name,
        tasks: action.tasks.map(parseTaskInput),
      })
      const problems = validatePlan(plan)
      if (problems.length > 0) throw new Error(problems.join('；'))
      const result = await installProtocol(project.path, project.name, plan)
      return {
        name,
        ok: true,
        summary: `写入任务规划（${plan.tasks.length} 个任务）`,
        text: `已写入 ${result.written.join('、')}\n任务：\n${plan.tasks.map((task) => `${task.id} ${task.title}${task.deps.length > 0 ? `（依赖 ${task.deps.join(',')}）` : ''}`).join('\n')}`,
      }
    }

    if (name === 'update_task') {
      const targetName = typeof action.project === 'string' && action.project !== '' ? action.project : options.projectName
      const project = await options.findProjectByName(targetName)
      if (project === undefined || project === null) throw new Error('没有这个项目')
      let summaryText = ''
      const saved = await mutatePlan(project.path, (plan) => {
        const task = plan.tasks.find((item) => item.id === action.id)
        if (task === undefined) throw new Error(`没有任务 ${action.id}`)
        if (['todo', 'doing', 'blocked', 'done'].includes(action.status)) {
          if (action.status === 'done') {
            const pending = task.deps.filter((dep) => plan.tasks.find((item) => item.id === dep)?.status !== 'done')
            if (pending.length > 0) throw new Error(`前置任务未完成：${pending.join('、')}`)
          }
          task.status = action.status
        }
        if (typeof action.note === 'string' && action.note.trim() !== '') {
          task.notes.push({ at: new Date().toISOString(), text: action.note.trim() })
        }
        task.updatedAt = new Date().toISOString()
        summaryText = `${task.id} ${task.title} 现在是 ${task.status}`
        return plan
      })
      return { name, ok: true, summary: `更新任务 ${action.id} → ${action.status}`, text: `${summaryText}（共 ${saved.tasks.length} 个任务）` }
    }

    if (name === 'create_project') {
      const projectName = typeof action.name === 'string' ? action.name.trim() : ''
      if (projectName === '') throw new Error('缺少项目名')
      const existing = await options.findProjectByName(projectName)
      if (existing !== undefined && existing !== null) throw new Error('同名项目已存在')
      const created = await createProject({
        rootDir: options.rootDir,
        vaultDir: options.vaultDir,
        name: projectName,
        summary: typeof action.summary === 'string' ? action.summary : undefined,
        stack: Array.isArray(action.stack) ? action.stack : [],
        category: typeof action.category === 'string' ? action.category : undefined,
      })
      return {
        name,
        ok: true,
        summary: `新建项目 ${created.slug}`,
        text: `已创建 ${created.dir}\n${created.written.join('\n')}`,
      }
    }

    if (name === 'list_vaults') {
      const vaults = await options.detectVaults()
      return {
        name,
        ok: true,
        summary: `检测到 ${vaults.length} 个 Obsidian 库`,
        text:
          vaults.length === 0
            ? '没有检测到本机 Obsidian 库。可以让用户手动选择目录，或用 connect_obsidian 指定完整路径。'
            : vaults.map((vault) => `${vault.open ? '（当前打开）' : ''}${vault.name} — ${vault.path}`).join('\n'),
      }
    }

    if (name === 'connect_obsidian') {
      const vaults = await options.detectVaults()
      const target =
        typeof action.path === 'string' && action.path.trim() !== ''
          ? action.path.trim()
          : vaults.find((vault) => vault.open)?.path ?? vaults[0]?.path
      if (target === undefined) throw new Error('没有检测到 Obsidian 库，请提供完整路径')
      await options.saveVaultDir(target)
      return { name, ok: true, summary: `知识库已连接：${target}`, text: `已把知识库设置为 ${target}` }
    }

    return { name, ok: false, summary: `未知动作 ${name}`, text: '没有这个动作，请使用动作列表里的名称' }
  } catch (error) {
    return { name, ok: false, summary: `${name} 失败`, text: error instanceof Error ? error.message : String(error), detail: 'failed' }
  }
}

export async function appendChatLog(dir, project, messages) {
  const safe = project === null || project === undefined ? '_global' : project.replace(/[^\w.-]+/g, '_')
  const file = path.join(dir, `${safe}.json`)
  const trimmed = messages.slice(-40)
  await mkdir(dir, { recursive: true })
  await writeFile(file, JSON.stringify({ updatedAt: new Date().toISOString(), messages: trimmed }, null, 2), 'utf8')
  return file
}

export async function readChatLog(dir, project) {
  const safe = project === null || project === undefined ? '_global' : project.replace(/[^\w.-]+/g, '_')
  try {
    const text = await readFile(path.join(dir, `${safe}.json`), 'utf8')
    const parsed = JSON.parse(text)
    return Array.isArray(parsed.messages) ? parsed.messages : []
  } catch {
    return []
  }
}

export { BLOCK_START, BLOCK_END, renderAgentsFile }
