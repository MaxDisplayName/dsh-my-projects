import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', 'dist', 'build', 'out', 'target',
  '.next', '.nuxt', '.output', 'coverage', '.venv', 'venv', 'env', '__pycache__',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.turbo', '.cache', '.idea',
  '.vscode', '.agentlog', '.work', 'renders', '.dsh',
])

const MAX_WALK_FILES = 6000
const MAX_WALK_DEPTH = 5

const EXT_LANGUAGE = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript',
  '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.vue': 'Vue', '.svelte': 'Svelte',
  '.py': 'Python', '.rs': 'Rust', '.java': 'Java', '.go': 'Go', '.kt': 'Kotlin',
  '.cs': 'C#', '.c': 'C', '.h': 'C', '.cpp': 'C++', '.hpp': 'C++', '.swift': 'Swift',
  '.rb': 'Ruby', '.php': 'PHP', '.html': 'HTML', '.css': 'CSS', '.scss': 'SCSS',
  '.less': 'Less', '.sql': 'SQL', '.sh': 'Shell', '.ps1': 'PowerShell',
}

const DEPENDENCY_TABLE = {
  // 前端
  vue: ['前端', 'Vue'], 'vue-router': ['前端', 'Vue Router'], pinia: ['前端', 'Pinia'],
  react: ['前端', 'React'], 'react-dom': ['前端', 'React'], 'react-router-dom': ['前端', 'React Router'],
  next: ['前端', 'Next.js'], nuxt: ['前端', 'Nuxt'], svelte: ['前端', 'Svelte'],
  '@sveltejs/kit': ['前端', 'SvelteKit'], vite: ['前端', 'Vite'], webpack: ['前端', 'Webpack'],
  typescript: ['前端', 'TypeScript'], tailwindcss: ['前端', 'Tailwind CSS'],
  'element-plus': ['前端', 'Element Plus'], antd: ['前端', 'Ant Design'],
  'naive-ui': ['前端', 'Naive UI'], echarts: ['前端', 'ECharts'], gsap: ['前端', 'GSAP'],
  lenis: ['前端', 'Lenis'], three: ['前端', 'Three.js'], d3: ['前端', 'D3'],
  // 后端与运行时
  express: ['后端', 'Express'], fastify: ['后端', 'Fastify'], hono: ['后端', 'Hono'],
  koa: ['后端', 'Koa'], '@nestjs/core': ['后端', 'NestJS'], fastapi: ['后端', 'FastAPI'],
  flask: ['后端', 'Flask'], django: ['后端', 'Django'], uvicorn: ['后端', 'Uvicorn'],
  httpx: ['后端', 'httpx'], 'spring-boot': ['后端', 'Spring Boot'],
  'spring-boot-starter-web': ['后端', 'Spring Boot'], 'mybatis-plus': ['后端', 'MyBatis-Plus'],
  flyway: ['后端', 'Flyway'], axum: ['后端', 'Axum'], tokio: ['后端', 'Tokio'],
  'actix-web': ['后端', 'Actix'], gin: ['后端', 'Gin'], gorm: ['后端', 'GORM'],
  // AI 与 Agent
  openai: ['AI 与 Agent', 'OpenAI SDK'], langchain: ['AI 与 Agent', 'LangChain'],
  '@langchain/core': ['AI 与 Agent', 'LangChain'], langgraph: ['AI 与 Agent', 'LangGraph'],
  '@anthropic-ai/sdk': ['AI 与 Agent', 'Claude SDK'], ollama: ['AI 与 Agent', 'Ollama'],
  transformers: ['AI 与 Agent', 'Transformers'], torch: ['AI 与 Agent', 'PyTorch'],
  chromadb: ['AI 与 Agent', 'Chroma'], 'faiss-cpu': ['AI 与 Agent', 'FAISS'],
  'sentence-transformers': ['AI 与 Agent', 'Sentence Transformers'],
  'pdfjs-dist': ['AI 与 Agent', 'pdf.js'], 'pdf.js': ['AI 与 Agent', 'pdf.js'],
  // 数据与存储
  prisma: ['数据与存储', 'Prisma'], '@prisma/client': ['数据与存储', 'Prisma'],
  typeorm: ['数据与存储', 'TypeORM'], sequelize: ['数据与存储', 'Sequelize'],
  mongoose: ['数据与存储', 'Mongoose'], 'sqlalchemy': ['数据与存储', 'SQLAlchemy'],
  'pydantic': ['数据与存储', 'Pydantic'], asyncpg: ['数据与存储', 'asyncpg'],
  psycopg2: ['数据与存储', 'PostgreSQL'], 'psycopg2-binary': ['数据与存储', 'PostgreSQL'],
  redis: ['数据与存储', 'Redis'], celery: ['数据与存储', 'Celery'],
  aiokafka: ['数据与存储', 'Kafka'], kafkajs: ['数据与存储', 'Kafka'],
  sqlx: ['数据与存储', 'sqlx'], 'better-sqlite3': ['数据与存储', 'SQLite'],
  // 桌面与端
  '@tauri-apps/api': ['桌面与端', 'Tauri'], tauri: ['桌面与端', 'Tauri'],
  electron: ['桌面与端', 'Electron'], 'react-native': ['桌面与端', 'React Native'],
  // 工程与工具
  eslint: ['工程与工具', 'ESLint'], vitest: ['工程与工具', 'Vitest'],
  jest: ['工程与工具', 'Jest'], pytest: ['工程与工具', 'pytest'],
  docker: ['工程与工具', 'Docker'], 'github-actions': ['工程与工具', 'GitHub Actions'],
  nginx: ['工程与工具', 'Nginx'],
}

const COMPOSE_IMAGES = {
  postgres: ['数据与存储', 'PostgreSQL'], 'postgresql': ['数据与存储', 'PostgreSQL'],
  mysql: ['数据与存储', 'MySQL'], mariadb: ['数据与存储', 'MariaDB'],
  redis: ['数据与存储', 'Redis'], mongo: ['数据与存储', 'MongoDB'],
  kafka: ['数据与存储', 'Kafka'], zookeeper: ['数据与存储', 'ZooKeeper'],
  nginx: ['工程与工具', 'Nginx'], minio: ['数据与存储', 'MinIO'],
  elasticsearch: ['数据与存储', 'Elasticsearch'],
}

const STATUS_LABELS = { active: '活跃', paused: '搁置', archived: '归档', unknown: '未识别' }

const CATEGORY_RULES = [
  ['桌面应用', /tauri|electron/i],
  ['全栈应用', /fastapi|flask|django|express|spring-boot|axum|gin|hono|koa/i],
  ['AI 应用', /langchain|langgraph|openai|anthropic|ollama|transformers|llm|deepseek|rag/i],
  ['前端应用', /vue|react|svelte|vite|next|nuxt/i],
  ['静态页面', /\.html?$/],
]

async function readText(file) {
  try {
    return await readFile(file, 'utf8')
  } catch {
    return undefined
  }
}

async function readJson(file) {
  const text = await readText(file)
  if (text === undefined) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

async function statOrUndefined(file) {
  try {
    return await stat(file)
  } catch {
    return undefined
  }
}

async function dirOrEmpty(dir) {
  try {
    return await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }
}

function cleanVersion(raw) {
  if (typeof raw !== 'string') return undefined
  const cleaned = raw.trim().replace(/^[\^~<>=v\s]+/, '').split(/[\s,|+]/)[0]
  if (cleaned === '' || cleaned === '*' || cleaned === 'latest') return undefined
  return cleaned.slice(0, 24)
}

function pushDependency(groups, group, label, version) {
  if (!group || !label) return
  let bucket = groups.get(group)
  if (bucket === undefined) {
    bucket = new Map()
    groups.set(group, bucket)
  }
  const previous = bucket.get(label)
  if (previous === undefined || (previous === '' && version)) bucket.set(label, version || '')
}

function groupsToArray(groups) {
  const order = ['前端', '后端', 'AI 与 Agent', '数据与存储', '桌面与端', '工程与工具']
  const items = []
  for (const groupName of order) {
    const bucket = groups.get(groupName)
    if (bucket === undefined || bucket.size === 0) continue
    const entries = [...bucket.entries()]
      .map(([name, version]) => ({ name, version: version || undefined }))
      .sort((left, right) => left.name.localeCompare(right.name, 'zh-Hans-CN'))
    items.push({ name: groupName, items: entries })
  }
  return items
}

/* ---------------------------------------------------------------- package.json */

function collectFromPackage(groups, pkg) {
  const all = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies }
  for (const [name, rawVersion] of Object.entries(all)) {
    const hit = DEPENDENCY_TABLE[name]
    if (hit === undefined) continue
    pushDependency(groups, hit[0], hit[1], cleanVersion(rawVersion))
  }
}

/* ------------------------------------------------------------ requirements.txt */

function collectFromRequirements(groups, text) {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#') || line.startsWith('-')) continue
    const match = /^([A-Za-z0-9_.\-\[\]]+)\s*(?:===|==|~=|>=|<=|>|<)?\s*([0-9][^\s;#]*)?/.exec(line)
    if (match === null) continue
    const name = match[1].toLowerCase().replace(/\[.*\]$/, '')
    const hit = DEPENDENCY_TABLE[name]
    if (hit !== undefined) pushDependency(groups, hit[0], hit[1], cleanVersion(match[2]))
  }
}

/* --------------------------------------------------------------- pyproject.toml */

function collectFromPyproject(groups, text) {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^["']|["'],?$/g, '')
    if (line === '' || line.startsWith('#')) continue
    const match = /^([A-Za-z0-9_.\-]+)\s*(?:\[[^\]]*\])?\s*(?:===|==|~=|>=|<=|>|<)?\s*([0-9][^\s"',;]*)?/.exec(line)
    if (match === null) continue
    const name = match[1].toLowerCase()
    const hit = DEPENDENCY_TABLE[name]
    if (hit !== undefined) pushDependency(groups, hit[0], hit[1], cleanVersion(match[2]))
  }
}

/* ---------------------------------------------------------------- Cargo.toml */

function collectFromCargo(groups, text) {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#') || line.startsWith('[')) continue
    const match = /^([A-Za-z0-9_\-]+)\s*=\s*(?:"([^"]+)"|\{[^}]*version\s*=\s*"([^"]+)")/.exec(line)
    if (match === null) continue
    const name = match[1].toLowerCase()
    const hit = DEPENDENCY_TABLE[name] ?? (name === 'tauri' ? ['桌面与端', 'Tauri'] : undefined)
    if (hit !== undefined) pushDependency(groups, hit[0], hit[1], cleanVersion(match[2] ?? match[3]))
  }
}

/* ------------------------------------------------------------------ go.mod */

function collectFromGoMod(groups, text) {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('//') || line.startsWith('module') || line.startsWith('go ')) continue
    const match = /^(?:require\s+)?([a-zA-Z0-9_.\-/]+)\s+v([0-9][^\s]*)/.exec(line)
    if (match === null) continue
    const base = match[1].split('/').pop().toLowerCase()
    const hit = DEPENDENCY_TABLE[base]
    if (hit !== undefined) pushDependency(groups, hit[0], hit[1], cleanVersion(match[2]))
  }
}

/* ---------------------------------------------------------------- pom.xml */

function collectFromPom(groups, text) {
  for (const match of text.matchAll(/<artifactId>([^<]+)<\/artifactId>/g)) {
    const artifact = match[1].trim()
    const hit = DEPENDENCY_TABLE[artifact]
    if (hit !== undefined) pushDependency(groups, hit[0], hit[1], undefined)
    if (artifact === 'mysql-connector-java' || artifact === 'postgresql') {
      pushDependency(groups, '数据与存储', artifact.startsWith('mysql') ? 'MySQL' : 'PostgreSQL', undefined)
    }
  }
}

/* --------------------------------------------------------- compose / images */

function collectFromCompose(groups, text) {
  for (const match of text.matchAll(/image:\s*["']?([a-zA-Z0-9_.\-/]+)(?::([0-9][^"'\s]*))?/g)) {
    const image = match[1].split('/').pop().toLowerCase()
    const hit = COMPOSE_IMAGES[image]
    if (hit !== undefined) pushDependency(groups, hit[0], hit[1], cleanVersion(match[2]))
  }
}

/* ------------------------------------------------------------------ 文件统计 */

async function walkStats(root) {
  const languages = new Map()
  let fileCount = 0
  let sizeBytes = 0
  let newest = 0
  let truncated = false

  async function visit(dir, depth) {
    if (truncated || depth > MAX_WALK_DEPTH) return
    const entries = await dirOrEmpty(dir)
    for (const entry of entries) {
      if (truncated) return
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith('.')) continue
        await visit(full, depth + 1)
        continue
      }
      if (!entry.isFile()) continue
      fileCount += 1
      if (fileCount > MAX_WALK_FILES) {
        truncated = true
        return
      }
      const info = await statOrUndefined(full)
      if (info === undefined) continue
      sizeBytes += info.size
      if (info.mtimeMs > newest) newest = info.mtimeMs
      const language = EXT_LANGUAGE[path.extname(entry.name).toLowerCase()]
      if (language !== undefined) {
        const current = languages.get(language) ?? { files: 0, bytes: 0 }
        current.files += 1
        current.bytes += info.size
        languages.set(language, current)
      }
    }
  }

  await visit(root, 0)
  const total = [...languages.values()].reduce((sum, entry) => sum + entry.files, 0) || 1
  const list = [...languages.entries()]
    .map(([name, entry]) => ({ name, files: entry.files, percent: Math.round((entry.files / total) * 100) }))
    .sort((left, right) => right.files - left.files)
    .slice(0, 6)
  return { languages: list, fileCount, sizeBytes, newest, truncated }
}

/* ---------------------------------------------------------------------- git */

async function readGit(dir) {
  const gitDir = path.join(dir, '.git')
  const head = await readText(path.join(gitDir, 'HEAD'))
  if (head === undefined) return undefined
  const result = { branch: undefined, remote: undefined, lastCommit: undefined, message: undefined }
  const branchMatch = /^ref:\s*refs\/heads\/(.+)$/m.exec(head.trim())
  result.branch = branchMatch?.[1] ?? (head.trim().slice(0, 7) || undefined)

  const config = await readText(path.join(gitDir, 'config'))
  if (config !== undefined) {
    const remoteMatch = /url\s*=\s*(.+)/.exec(config)
    if (remoteMatch !== null) result.remote = remoteMatch[1].trim()
  }

  const logs = await readText(path.join(gitDir, 'logs', 'HEAD'))
  if (logs !== undefined) {
    const lines = logs.trim().split(/\r?\n/)
    const last = lines[lines.length - 1]
    const match = /(\d{10,})\s+[+-]\d{4}\t(.*)$/.exec(last)
    if (match !== null) {
      result.lastCommit = Number.parseInt(match[1], 10) * 1000
      result.message = match[2].replace(/^commit(?: \(initial\))?:\s*/, '').slice(0, 120)
    }
  }
  return result
}

/* -------------------------------------------------------------------- README */

function stripMarkdown(text) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_`~>#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function looksTemplate(text) {
  if (typeof text !== 'string') return true
  return /this template should help|learn more about|for more information|recommended ide|ide support|vue docs|scaling up guide|generated by create-|lorem ipsum/i.test(text)
}

function summarizeReadme(text) {
  if (text === undefined) return { title: undefined, summary: undefined }
  const withoutFrontmatter = text.replace(/^---[\s\S]*?\n---\s*\n/, '')
  const lines = withoutFrontmatter.split(/\r?\n/)
  let title
  const paragraphs = []
  let current = []
  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (line.startsWith('#')) {
      if (title === undefined && line.length > 2) title = stripMarkdown(line.replace(/^#+\s*/, ''))
      if (current.length > 0) {
        paragraphs.push(current.join(' '))
        current = []
      }
      continue
    }
    if (line === '') {
      if (current.length > 0) {
        paragraphs.push(current.join(' '))
        current = []
      }
      continue
    }
    if (/^(\||!\[|\[!\[|<img|<badge|\[\s*\]|\d+\.|-) /.test(line)) continue
    current.push(line)
  }
  if (current.length > 0) paragraphs.push(current.join(' '))

  for (const paragraph of paragraphs) {
    if (/^[|\-=:\s]+$/.test(paragraph)) continue
    const plain = stripMarkdown(paragraph)
    if (plain.length < 12) continue
    if (/^(badge|license|build|passing|coverage)$/i.test(plain)) continue
    if (/this template should help|a vite \+ vue|generated by create-|write your project description|lorem ipsum|learn more about|recommended ide|ide support/i.test(plain)) continue
    return { title, summary: plain.length > 200 ? `${plain.slice(0, 200)}…` : plain }
  }
  return { title, summary: undefined }
}

/* ------------------------------------------------------------------ 项目扫描 */

const MANIFEST_FILES = ['package.json', 'requirements.txt', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml', 'Dockerfile', 'docker-compose.yml']

async function hasManifest(dir) {
  for (const file of MANIFEST_FILES) {
    if ((await statOrUndefined(path.join(dir, file))) !== undefined) return true
  }
  return (await statOrUndefined(path.join(dir, 'src-tauri', 'tauri.conf.json'))) !== undefined
}

/** Root plus up to two levels of subprojects (frontend/, backend/, apps/web, services/api…). */
async function manifestRoots(dir) {
  const roots = [dir]
  const containers = new Set(['apps', 'packages', 'services', 'modules', 'workspaces'])
  for (const entry of await dirOrEmpty(dir)) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
    const sub = path.join(dir, entry.name)
    if (await hasManifest(sub)) roots.push(sub)
    if (containers.has(entry.name.toLowerCase())) {
      for (const nested of await dirOrEmpty(sub)) {
        if (!nested.isDirectory() || nested.name.startsWith('.')) continue
        if (SKIP_DIRS.has(nested.name)) continue
        if (await hasManifest(path.join(sub, nested.name))) roots.push(path.join(sub, nested.name))
        if (roots.length >= 12) break
      }
    }
    if (roots.length >= 12) break
  }
  return roots
}

async function readManifests(root) {
  const [pkg, tauriConf, pyproject, requirements, cargo, gomod, pom, composeText, dockerfile] = await Promise.all([
    readJson(path.join(root, 'package.json')),
    readJson(path.join(root, 'tauri.conf.json')).then((value) => value ?? readJson(path.join(root, 'src-tauri', 'tauri.conf.json'))),
    readText(path.join(root, 'pyproject.toml')),
    readText(path.join(root, 'requirements.txt')),
    readText(path.join(root, 'Cargo.toml')),
    readText(path.join(root, 'go.mod')),
    readText(path.join(root, 'pom.xml')),
    readText(path.join(root, 'docker-compose.yml')).then((value) => value ?? readText(path.join(root, 'docker-compose.yaml'))).then((value) => value ?? readText(path.join(root, 'compose.yml'))),
    readText(path.join(root, 'Dockerfile')),
  ])
  return { pkg, tauriConf, pyproject, requirements, cargo, gomod, pom, composeText, dockerfile }
}

function firstReadme(texts) {
  for (const text of texts) {
    if (text === undefined) continue
    if (text.trim() !== '') return text
  }
  return undefined
}

export async function scanProject(dir) {
  const name = path.basename(dir)
  const roots = await manifestRoots(dir)
  const manifests = await Promise.all(roots.map((root) => readManifests(root)))

  const readmes = await Promise.all([
    readText(path.join(dir, 'README.md')),
    readText(path.join(dir, 'readme.md')),
    readText(path.join(dir, 'Readme.md')),
  ])
  const [changelogText, composeText, dockerfile] = await Promise.all([
    readText(path.join(dir, 'CHANGELOG.md')),
    manifests.find((entry) => entry.composeText !== undefined)?.composeText,
    manifests.find((entry) => entry.dockerfile !== undefined)?.dockerfile,
  ])

  const groups = new Map()
  for (const manifest of manifests) {
    if (manifest.pkg !== undefined) collectFromPackage(groups, manifest.pkg)
    if (manifest.requirements !== undefined) collectFromRequirements(groups, manifest.requirements)
    if (manifest.pyproject !== undefined) collectFromPyproject(groups, manifest.pyproject)
    if (manifest.cargo !== undefined) collectFromCargo(groups, manifest.cargo)
    if (manifest.gomod !== undefined) collectFromGoMod(groups, manifest.gomod)
    if (manifest.pom !== undefined) collectFromPom(groups, manifest.pom)
  }
  if (composeText !== undefined) collectFromCompose(groups, composeText)
  if (dockerfile !== undefined) pushDependency(groups, '工程与工具', 'Docker', undefined)

  const workflows = await dirOrEmpty(path.join(dir, '.github', 'workflows'))
  if (workflows.some((entry) => entry.isFile())) pushDependency(groups, '工程与工具', 'GitHub Actions', undefined)

  const stack = groupsToArray(groups)

  const rootManifest = manifests[0]
  const pkgVersion = rootManifest.pkg?.version
  const tauriVersion = rootManifest.tauriConf?.version
  const pyprojectVersion = rootManifest.pyproject === undefined ? undefined : /^\s*version\s*=\s*["']([^"']+)/m.exec(rootManifest.pyproject)?.[1]
  const cargoVersion = rootManifest.cargo === undefined ? undefined : /^version\s*=\s*"([^"]+)"/m.exec(rootManifest.cargo)?.[1]
  const version = cleanVersion(pkgVersion) ?? cleanVersion(tauriVersion) ?? cleanVersion(pyprojectVersion) ?? cleanVersion(cargoVersion)

  const stats = await walkStats(dir)
  const git = await readGit(dir)
  const readmeText = firstReadme(readmes)
  const readme = summarizeReadme(readmeText)

  const docsEntries = await dirOrEmpty(path.join(dir, 'docs'))
  const docFiles = docsEntries.filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
  const rootEntries = await dirOrEmpty(dir)
  const hasTests = rootEntries.some((entry) => entry.isDirectory() && /^(tests?|__tests__|spec)$/i.test(entry.name))

  const markers = [
    manifests.some((entry) => entry.pkg !== undefined) ? 'package.json' : '',
    manifests.some((entry) => entry.requirements !== undefined) ? 'requirements.txt' : '',
    manifests.some((entry) => entry.pyproject !== undefined) ? 'pyproject.toml' : '',
    manifests.some((entry) => entry.cargo !== undefined) ? 'Cargo.toml' : '',
    manifests.some((entry) => entry.gomod !== undefined) ? 'go.mod' : '',
    manifests.some((entry) => entry.pom !== undefined) ? 'pom.xml' : '',
  ].join(' ')

  let category = '其他'
  for (const [label, pattern] of CATEGORY_RULES) {
    if (pattern.test(markers) || pattern.test(stack.map((group) => group.items.map((item) => item.name).join(' ')).join(' '))) {
      category = label
      break
    }
  }

  const lastActivity = Math.max(stats.newest, git?.lastCommit ?? 0)
  const ageDays = lastActivity === 0 ? undefined : Math.round((Date.now() - lastActivity) / 86400000)
  const derivedStatus = ageDays === undefined ? 'unknown' : ageDays <= 45 ? 'active' : ageDays <= 180 ? 'paused' : 'archived'

  return {
    name,
    path: dir,
    title: readme.title ?? name,
    version,
    summary: readme.summary,
    summarySource: readme.summary === undefined ? 'none' : 'readme',
    derivedStatus,
    derivedCategory: category,
    stack,
    languages: stats.languages,
    fileCount: stats.fileCount,
    sizeBytes: stats.sizeBytes,
    git,
    lastActivity: lastActivity || undefined,
    ageDays,
    docs: {
      readme: readmeText !== undefined,
      docsCount: docFiles.length,
      changelog: changelogText !== undefined,
      tests: hasTests,
    },
  }
}

export async function listProjectDirs(root) {
  const entries = await dirOrEmpty(root)
  const dirs = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry.name)) continue
    dirs.push(path.join(root, entry.name))
  }
  return dirs.sort((left, right) => left.localeCompare(right, 'zh-Hans-CN'))
}

export { STATUS_LABELS, cleanVersion, stripMarkdown, looksTemplate }
