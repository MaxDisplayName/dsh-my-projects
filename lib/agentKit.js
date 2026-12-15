import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const SKILL_MARKER = '.my-projects.json'

export const AGENT_SKILLS = [
  {
    name: 'my-projects-init',
    body: 'my-projects-init.md',
    description: '在「我的项目」里新建项目时使用：确认名称、目标、技术栈后，调用插件命令行创建 README、八类文档和 Obsidian 笔记。',
  },
  {
    name: 'my-projects-plan',
    body: 'my-projects-plan.md',
    description: '为「我的项目」管理的项目拆任务、写或重排任务规划（tasks.json、AGENTS.md、plan.mjs）时使用：先读项目，再调用插件命令行写入。',
  },
]

export const AGENT_TARGETS = [
  { id: 'claude', name: 'Claude Code', dir: '.claude' },
  { id: 'codex', name: 'Codex', dir: '.codex' },
]

function targetSkillsDir(homeDir, dir) {
  return path.join(homeDir, dir, 'skills')
}

async function readMarker(dir) {
  try {
    return JSON.parse(await readFile(path.join(dir, SKILL_MARKER), 'utf8'))
  } catch {
    return null
  }
}

async function existsDir(dir) {
  try {
    return (await stat(dir)).isDirectory()
  } catch {
    return false
  }
}

export async function agentSkillStatus({ homeDir = os.homedir(), currentVersion }) {
  const agents = []
  for (const target of AGENT_TARGETS) {
    const skillsDir = targetSkillsDir(homeDir, target.dir)
    let installedCount = 0
    const versions = new Set()
    const conflicts = []
    for (const skill of AGENT_SKILLS) {
      const dir = path.join(skillsDir, skill.name)
      if (!(await existsDir(dir))) continue
      const marker = await readMarker(dir)
      if (marker !== null && marker.plugin === 'dsh-my-projects' && marker.skill === skill.name) {
        installedCount += 1
        versions.add(marker.version)
      } else {
        conflicts.push(dir)
      }
    }
    const installed = installedCount === AGENT_SKILLS.length
    const version = versions.size === 1 ? [...versions][0] : null
    agents.push({
      id: target.id,
      name: target.name,
      skillsDir,
      exists: await existsDir(path.join(homeDir, target.dir)),
      installed,
      partial: installedCount > 0 && installedCount < AGENT_SKILLS.length,
      version,
      outdated: installed && version !== currentVersion,
      conflicts,
    })
  }
  return agents
}

function skillFile(skill, body) {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n---\n\n${body}`
}

/** Copy the self-contained CLI and its two local modules into the agent-kit directory. */
export async function ensureAgentKit({ kitDir, assetsDir, libDir, version, dataFile }) {
  await mkdir(kitDir, { recursive: true })
  await writeFile(path.join(kitDir, 'package.json'), JSON.stringify({ name: 'my-projects-agent-kit', private: true, type: 'module' }, null, 2) + '\n', 'utf8')
  await writeFile(path.join(kitDir, 'cli.mjs'), await readFile(path.join(assetsDir, 'agent-kit', 'cli.mjs'), 'utf8'), 'utf8')
  await writeFile(path.join(kitDir, 'scaffold.js'), await readFile(path.join(libDir, 'scaffold.js'), 'utf8'), 'utf8')
  await writeFile(path.join(kitDir, 'plan.js'), await readFile(path.join(libDir, 'plan.js'), 'utf8'), 'utf8')
  await writeFile(path.join(kitDir, 'config.json'), JSON.stringify({ dataFile, version }, null, 2) + '\n', 'utf8')
  return kitDir
}

/** Install the two skills for selected agents. Refuses to overwrite directories the plugin does not own. */
export async function installAgentSkills({ targetIds, homeDir = os.homedir(), version, assetsDir }) {
  const targets = AGENT_TARGETS.filter((target) => targetIds.includes(target.id))
  if (targets.length === 0) throw new Error('没有可安装的 Agent。')
  const conflicts = []
  for (const target of targets) {
    const skillsDir = targetSkillsDir(homeDir, target.dir)
    for (const skill of AGENT_SKILLS) {
      const dir = path.join(skillsDir, skill.name)
      if (!(await existsDir(dir))) continue
      const marker = await readMarker(dir)
      if (marker === null || marker.plugin !== 'dsh-my-projects' || marker.skill !== skill.name) conflicts.push(dir)
    }
  }
  if (conflicts.length > 0) {
    throw new Error(`这些同名技能目录不是本插件安装的，未覆盖：${conflicts.join('、')}。请先删除或改名后重试。`)
  }
  const bodies = new Map()
  for (const skill of AGENT_SKILLS) bodies.set(skill.name, await readFile(path.join(assetsDir, 'skills', skill.body), 'utf8'))
  for (const target of targets) {
    const skillsDir = targetSkillsDir(homeDir, target.dir)
    for (const skill of AGENT_SKILLS) {
      const dir = path.join(skillsDir, skill.name)
      await mkdir(dir, { recursive: true })
      await writeFile(path.join(dir, 'SKILL.md'), skillFile(skill, bodies.get(skill.name)), 'utf8')
      await writeFile(path.join(dir, SKILL_MARKER), JSON.stringify({ plugin: 'dsh-my-projects', skill: skill.name, version }, null, 2) + '\n', 'utf8')
    }
  }
  return agentSkillStatus({ homeDir, currentVersion: version })
}
