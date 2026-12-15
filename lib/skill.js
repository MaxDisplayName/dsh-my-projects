import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ASSETS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'skills')
const PROVIDER_NAME = 'my-projects'

const CANDIDATES = [
  {
    name: 'my-projects',
    description:
      '在「我的项目」面板管理的项目里开发时用：先读项目现状和下一个可开始任务，完成后汇报进度。也用于新建项目和拆任务规划。',
    invocation: { modelInvocable: true, userInvocable: false },
    provider: PROVIDER_NAME,
    source: 'bundled',
    resourceBase: { kind: 'directory', path: ASSETS_DIR },
    rank: 100,
    locator: 'my-projects.md',
  },
  {
    name: 'my-projects-init',
    description:
      '在「我的项目」里初始化一个全新项目时用：确认名称、目标、技术栈后，创建 README、八类文档和 Obsidian 项目笔记。DSH 内优先用 my_projects_create；外部 Agent 用该技能的 CLI。',
    invocation: { modelInvocable: true, userInvocable: true },
    provider: PROVIDER_NAME,
    source: 'bundled',
    resourceBase: { kind: 'directory', path: ASSETS_DIR },
    rank: 100,
    locator: 'my-projects-init.md',
  },
  {
    name: 'my-projects-plan',
    description:
      '为「我的项目」管理的项目拆任务、写或重排任务规划（tasks.json、AGENTS.md、plan.mjs）时用。DSH 内优先用 my_projects_plan；外部 Agent 用该技能的 CLI。',
    invocation: { modelInvocable: true, userInvocable: true },
    provider: PROVIDER_NAME,
    source: 'bundled',
    resourceBase: { kind: 'directory', path: ASSETS_DIR },
    rank: 100,
    locator: 'my-projects-plan.md',
  },
]

const provider = {
  name: PROVIDER_NAME,
  list: () => Promise.resolve(CANDIDATES),
  async get(candidate) {
    const body = await readFile(path.join(ASSETS_DIR, candidate.locator), 'utf8')
    return {
      name: candidate.name,
      description: candidate.description,
      invocation: candidate.invocation,
      provider: candidate.provider,
      source: candidate.source,
      ...(candidate.resourceBase === undefined ? {} : { resourceBase: candidate.resourceBase }),
      content: body,
    }
  },
}

/** Mount the bundled skills only when the composition carries the `skills` service. */
export function registerSkill(ctx) {
  return ctx.inject(['skills'], (scope) => {
    scope.skills.registerProvider(() => provider)
  })
}
