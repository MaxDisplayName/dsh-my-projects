import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const skipDirs = new Set(['node_modules', 'tmp', '.git'])
const required = [
  'package.json',
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'LICENSE',
  'THIRD-PARTY-NOTICES.md',
  'locale/zh.json',
  'locale/en.json',
  'docs/DETAIL.md',
  'assets/skills/my-projects.md',
  'vendor/marked.esm.js',
  'vendor/purify.es.mjs',
  'vendor/licenses/marked-LICENSE.md',
  'vendor/licenses/dompurify-LICENSE',
]

const personalPatterns = [
  { name: 'Windows 用户目录', pattern: /C:\\Users\\[A-Za-z0-9._-]+/i },
  { name: 'macOS/Linux 用户目录', pattern: /\/home\/[A-Za-z0-9._-]+/i },
  { name: '本机绝对路径示例', pattern: /[A-Z]:\\Users\\/i },
]

const problems = []
const warnings = []
const files = []

async function walk(dir, relative) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name) || entry.name.startsWith('.') && entry.name !== '.gitignore') continue
    const full = path.join(dir, entry.name)
    const rel = relative === '' ? entry.name : `${relative}/${entry.name}`
    if (entry.isDirectory()) await walk(full, rel)
    else files.push(rel)
  }
}
await walk(root, '')

for (const file of required) {
  if (!files.includes(file)) problems.push(`缺少必需文件：${file}`)
}

let totalBytes = 0
for (const file of files) {
  const info = await stat(path.join(root, file))
  totalBytes += info.size
  if (info.size > 5 * 1024 * 1024) warnings.push(`文件超过 5 MB：${file}`)
  if (file === 'scripts/check-package.mjs') continue
  if (!/\.(md|json|ya?ml|js|mjs|svg|txt)$/i.test(file)) continue
  const text = await readFile(path.join(root, file), 'utf8')
  for (const check of personalPatterns) {
    const match = check.pattern.exec(text)
    if (match !== null) problems.push(`${file} 命中${check.name}：${match[0]}`)
  }
}

if (!/dsh-my-projects/.test(await readFile(path.join(root, 'package.json'), 'utf8'))) {
  problems.push('package.json 的包名不是 dsh-my-projects')
}

const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
if (packageJson.author === undefined) warnings.push('package.json 缺少 author')
if (packageJson.repository === undefined) warnings.push('package.json 缺少 repository')

console.log(`扫描 ${files.length} 个文件，共 ${(totalBytes / 1024 / 1024).toFixed(2)} MB`)
for (const warning of warnings) console.log(`提示：${warning}`)
if (problems.length > 0) {
  console.error('发现需要处理的问题：')
  for (const problem of problems) console.error(`- ${problem}`)
  process.exit(1)
}
console.log('检查通过：没有个人路径、项目名或缺失文件。')
