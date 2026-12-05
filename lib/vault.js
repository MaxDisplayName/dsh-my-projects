import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const NOTE_KINDS = [
  ['架构与技术栈', /技术栈|架构|技术选型|stacks?|architecture/i],
  ['设计决策', /设计决策|关键设计|决策|adr|design/i],
  ['经验与复盘', /经验|踩坑|教训|复盘|总结|lessons|retro/i],
  ['进度与路线', /进度|路线|迭代|里程碑|progress|roadmap/i],
  ['部署与运维', /部署|运维|上线|runbook|deploy/i],
  ['需求与产品', /需求|产品需求|prd|原型/i],
  ['接口与契约', /接口|契约|api|事件|协议/i],
  ['测试与评测', /测试|验收|评测|性能|benchmark|eval/i],
  ['实验与数据', /实验|数据|数据集|结果/i],
  ['面试材料', /面试|简历|star|interview/i],
  ['项目简介', /简介|概述|readme|总览/i],
]

const SKIP = new Set(['.obsidian', '.git', '.github', '.trash', 'node_modules', 'templates'])

async function readText(file) {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return undefined
  }
}

async function listDirs(dir) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

function parseScalar(raw) {
  const value = raw.trim()
  if (value === '') return undefined
  if (/^["']/.test(value)) {
    return value.replace(/^["']|["']$/g, '').replace(/\\\\/g, '\\')
  }
  return value
}

/** Minimal YAML subset for note frontmatter: scalars, inline arrays, indented lists. */
export function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (match === null) return {}
  const fields = {}
  const lines = match[1].split(/\r?\n/)
  let pendingKey
  let pendingList
  const flush = () => {
    if (pendingKey !== undefined && pendingList !== undefined) fields[pendingKey] = pendingList
    pendingKey = undefined
    pendingList = undefined
  }
  for (const rawLine of lines) {
    if (rawLine.trim() === '' || rawLine.trim().startsWith('#')) continue
    const listItem = /^\s+-\s+(.*)$/.exec(rawLine)
    if (listItem !== null && pendingKey !== undefined) {
      const item = parseScalar(listItem[1])
      if (item !== undefined) {
        if (pendingList === undefined) pendingList = []
        pendingList.push(item)
      }
      continue
    }
    flush()
    const pair = /^([A-Za-z0-9_\-]+)\s*:\s*(.*)$/.exec(rawLine)
    if (pair === null) continue
    const key = pair[1]
    const rawValue = pair[2]
    if (rawValue === '') {
      pendingKey = key
      continue
    }
    const inlineArray = /^\[(.*)\]$/.exec(rawValue.trim())
    if (inlineArray !== null) {
      fields[key] = inlineArray[1]
        .split(',')
        .map((part) => parseScalar(part))
        .filter((part) => part !== undefined)
      continue
    }
    fields[key] = parseScalar(rawValue)
  }
  flush()
  return fields
}

function classifyNote(fileName) {
  const base = fileName.replace(/\.md$/i, '')
  for (const [kind, pattern] of NOTE_KINDS) {
    if (pattern.test(base)) return kind
  }
  return '其他笔记'
}

function normalizePath(value) {
  if (typeof value !== 'string') return undefined
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

async function readNote(file) {
  const text = await readText(file)
  if (text === undefined) return undefined
  const info = await stat(file).catch(() => undefined)
  const fields = parseFrontmatter(text)
  const body = text.replace(/^---[\s\S]*?\n---/, '')
  const heading = /^#\s+(.+)$/m.exec(body)
  const noteDir = path.basename(path.dirname(file))
  const slug = absSlug(file)
  const title = typeof fields.title === 'string' && fields.title !== ''
    ? fields.title
    : heading?.[1]?.trim() ?? path.basename(file, '.md')
  return {
    file,
    slug,
    noteDir,
    title,
    kind: classifyNote(path.basename(file)),
    frontmatter: fields,
    excerpt: excerptOf(body),
    mtime: info?.mtimeMs,
    isMain: path.basename(file, '.md').toLowerCase() === noteDir.toLowerCase(),
  }
}

/** First readable paragraph of a note, used when the frontmatter has no summary. */
function excerptOf(body) {
  const lines = body.split(/\r?\n/)
  const paragraph = []
  const flush = () => {
    const plain = paragraph
      .join(' ')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/[*_`~>#|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    paragraph.length = 0
    if (plain.length < 15) return undefined
    if (/^[|\-=:\s]+$/.test(plain)) return undefined
    if (/^(\[\[|dsh|updated|更新)/i.test(plain)) return undefined
    return plain.length > 180 ? `${plain.slice(0, 180)}…` : plain
  }
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line.startsWith('#')) {
      const found = flush()
      if (found !== undefined) return found
      continue
    }
    if (line === '') {
      const found = flush()
      if (found !== undefined) return found
      continue
    }
    if (/^(\||-{3,}|```)/.test(line)) continue
    if (line.startsWith('>')) continue
    paragraph.push(line)
  }
  return flush()
}

function absSlug(file) {
  const dir = path.basename(path.dirname(file))
  return dir.toLowerCase()
}

/** Choose the note that introduces the project, not the alphabetically first chapter. */
function scoreMainNote(note, folderSlug) {
  const fields = note.frontmatter
  const base = path.basename(note.file, '.md').toLowerCase()
  let score = 0
  if (base === folderSlug) score += 12
  else if (base.startsWith(folderSlug)) score += 2
  if (fields.type === 'project') score += 5
  if (typeof fields['source-code'] === 'string') score += 6
  if (typeof fields.summary === 'string') score += 5
  if (typeof fields.status === 'string') score += 2
  if (Array.isArray(fields.tags)) score += 1
  if (/简介|概述|readme|总览|全链路/i.test(note.title)) score += 3
  score -= Math.min(4, Math.floor(note.title.length / 50))
  return score
}

/**
 * Index the vault's `projects/` folder.
 * Each entry is keyed by folder slug, and also exposes a normalized `source-code`.
 */
export async function scanVault(vaultDir) {
  const projectsRoot = path.join(vaultDir, 'projects')
  const result = { ok: false, path: projectsRoot, entries: [] }
  const rootInfo = await stat(projectsRoot).catch(() => undefined)
  if (rootInfo === undefined || !rootInfo.isDirectory()) return result

  const dirs = (await listDirs(projectsRoot)).filter((entry) => entry.isDirectory() && !SKIP.has(entry.name))
  for (const dirEntry of dirs) {
    const dir = path.join(projectsRoot, dirEntry.name)
    const notes = []
    async function collect(current) {
      for (const entry of await listDirs(current)) {
        if (SKIP.has(entry.name)) continue
        const full = path.join(current, entry.name)
        if (entry.isDirectory()) await collect(full)
        else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
          const note = await readNote(full)
          if (note !== undefined) notes.push(note)
        }
      }
    }
    await collect(dir)
    if (notes.length === 0) continue
    notes.sort((left, right) => left.title.localeCompare(right.title, 'zh-Hans-CN'))
    const folderSlug = dirEntry.name.toLowerCase()
    const main = [...notes].sort((left, right) => scoreMainNote(right, folderSlug) - scoreMainNote(left, folderSlug))[0]
    const fm = main.frontmatter
    result.entries.push({
      slug: dirEntry.name.toLowerCase(),
      dir,
      main,
      notes,
      title: main.title,
      summary: typeof fm.summary === 'string' ? fm.summary : undefined,
      status: typeof fm.status === 'string' ? fm.status : undefined,
      tags: Array.isArray(fm.tags) ? fm.tags : undefined,
      sourceCode: normalizePath(fm['source-code']),
      updated: notes.reduce((newest, note) => Math.max(newest, note.mtime ?? 0), 0) || undefined,
    })
  }
  result.ok = true
  result.entries.sort((left, right) => (right.updated ?? 0) - (left.updated ?? 0))
  return result
}

/** Pick the vault entry that owns one source directory. */
export function matchEntry(entries, project) {
  const target = normalizePath(project.path)
  const bySource = entries.find((entry) => entry.sourceCode !== undefined && entry.sourceCode === target)
  if (bySource !== undefined) return bySource
  const name = project.name.toLowerCase()
  const bySlug = entries.find((entry) => entry.slug === name)
  if (bySlug !== undefined) return bySlug
  return entries.find((entry) => {
    const alias = normalizePath(entry.main.frontmatter.alias)
    return alias !== undefined && path.basename(alias) === name
  })
}
