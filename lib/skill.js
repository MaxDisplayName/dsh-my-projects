import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ASSETS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'skills')
const PROVIDER_NAME = 'my-projects'

const CANDIDATE = {
  name: 'my-projects',
  description:
    '在「我的项目」面板管理的项目里开发时用：先读项目现状和下一个可开始任务，完成后汇报进度。也用于新建项目和拆任务规划。',
  invocation: { modelInvocable: true, userInvocable: false },
  provider: PROVIDER_NAME,
  source: 'bundled',
  resourceBase: { kind: 'directory', path: ASSETS_DIR },
  rank: 100,
  locator: 'my-projects.md',
}

const provider = {
  name: PROVIDER_NAME,
  list: () => Promise.resolve([CANDIDATE]),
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

/** Mount the bundled skill only when the composition carries the `skills` service. */
export function registerSkill(ctx) {
  return ctx.inject(['skills'], (scope) => {
    scope.skills.registerProvider(() => provider)
  })
}
