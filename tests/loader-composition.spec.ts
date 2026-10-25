/**
 * REAL-composition: boot test-only cordis.yml through Loader + Include and
 * assert the model-visible `rules:project` section from the shipped plugin export.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import type { Agent } from '@deepseek-ai/dsh-agent'
import * as ProjectRules from '@firefly0621/dsh-always-apply'
import { SECTION_NAME } from '@firefly0621/dsh-always-apply'

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

function agentStub(cwd: string): Agent {
  return {
    session: {
      header: { origin: 'user', cwd },
      snapshotEvents: () => [],
    },
  } as unknown as Agent
}

async function loadComposition(): Promise<Context> {
  root = await mkdtemp(join(tmpdir(), 'dsh-rules-loader-'))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-system-prompt'",
    '- id: rules',
    "  name: '@firefly0621/dsh-always-apply'",
    '',
  ].join('\n'))

  const ctx = new Context()
  context = ctx
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@firefly0621/dsh-always-apply', ProjectRules],
  ])
  ctx.loader.internal = {
    version: 'v2',
    async import(specifier: string) {
      if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
      return modules.get(specifier)
    },
  } as unknown as NonNullable<typeof ctx.loader.internal>
  await ctx.loader.create({
    name: 'cordis:include',
    config: { path: pathToFileURL(configPath).href },
  })
  await ctx.loader.await()
  return ctx
}

describe('always-apply real composition', () => {
  it('boots from cordis.yml and injects rules:project', async () => {
    const workspace = await mkdtemp(join(tmpdir(), 'dsh-rules-ws-'))
    try {
      const rulesDir = join(workspace, '.dsh', 'rules')
      await mkdir(rulesDir, { recursive: true })
      await writeFile(join(rulesDir, 'always.mdc'), '---\nalwaysApply: true\n---\nLoader body.\n', 'utf8')

      const ctx = await loadComposition()
      const assembly = await ctx.systemPrompt.assemble({
        agent: agentStub(workspace),
        signal: new AbortController().signal,
      })
      expect(assembly.sections[0]?.name).toBe(SECTION_NAME)
      expect(assembly.sections.map(section => section.text).join('')).toContain('Loader body.')
    } finally {
      await rm(workspace, { recursive: true, force: true })
    }
  })
})
