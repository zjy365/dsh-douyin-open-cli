import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import CliAccounts from '@deepseek-ai/dsh-cli-account'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import { ToolsService, type ToolRegistry } from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import * as DouyinPlugin from '../src/index.ts'
import { TestSubprocessRuntime, withTempDir } from './harness.ts'

class TestSessionProjections extends Service {
  constructor(ctx: Context) {
    super(ctx, 'sessionProjections' as never)
  }

  async register() {
    return {
      stateOf: () => undefined,
      dispose: () => {},
    }
  }
}

function installTestToolRoot(root: Context): void {
  const included: Pick<ToolRegistry, 'get' | 'getAll'>[] = []
  root.tools.setRoot({
    register: () => () => {},
    include: (src) => {
      included.push(src)
      return () => {
        const i = included.indexOf(src)
        if (i >= 0) included.splice(i, 1)
      }
    },
    get: (name, scope) => included.map((s) => s.get(name, scope)).find((x) => x !== undefined),
    getAll: (scope) => included.flatMap((s) => s.getAll(scope)),
  })
}

describe('Douyin Open CLI Cordis plugin integration & package contracts', () => {
  it('validates configuration eagerly (fail loud)', () => {
    expect(() =>
      DouyinPlugin.validateDouyinConfig({
        installMode: 'auto',
        channel: 'invalid-channel' as never,
        loginTimeoutSeconds: 180,
        toolTimeoutMs: 60_000,
      }),
    ).toThrow(/Invalid Douyin channel/)

    expect(() =>
      DouyinPlugin.validateDouyinConfig({
        installMode: 'auto',
        binDir: '   ',
        loginTimeoutSeconds: 180,
        toolTimeoutMs: 60_000,
      }),
    ).toThrow(/Invalid binDir/)

    expect(() =>
      DouyinPlugin.validateDouyinConfig({
        installMode: 'auto',
        loginTimeoutSeconds: 5,
        toolTimeoutMs: 60_000,
      }),
    ).toThrow(/loginTimeoutSeconds/)

    expect(() =>
      DouyinPlugin.validateDouyinConfig({
        installMode: 'auto',
        loginTimeoutSeconds: 180,
        toolTimeoutMs: 100,
      }),
    ).toThrow(/toolTimeoutMs/)
  })

  it('mounts cleanly with SkillFilesystem, SystemPrompt, and Tools without requiring cliAccounts', async () => {
    await withTempDir(async (dir) => {
      const binDir = join(dir, 'bin')
      await mkdir(binDir, { recursive: true })
      const fakeBin = join(binDir, process.platform === 'win32' ? 'douyin-open-cli.exe' : 'douyin-open-cli')
      await writeFile(fakeBin, '#!/bin/sh\necho "{}"\n', 'utf8')
      if (process.platform !== 'win32') await chmod(fakeBin, 0o755)

      const root = new Context()
      await root.plugin(TestSessionProjections)
      await root.plugin(SystemPrompt)
      await root.plugin(SkillRegistry)
      await root.plugin(ToolsService)
      installTestToolRoot(root)
      await root.plugin(TestSubprocessRuntime)

      await root.plugin(DouyinPlugin, {
        installMode: 'system',
        binDir,
        configDir: join(dir, 'cfg'),
        loginTimeoutSeconds: 180,
        toolTimeoutMs: 30_000,
      })

      // Allow initial background system detection + bundle assembly to settle.
      await new Promise((r) => setTimeout(r, 30))

      // Skill is immediately registered and discoverable via ctx.skills.
      const skill = await root.skills.get('douyin', { cwd: dir })
      expect(skill?.name).toBe('douyin')
      expect(skill?.content.length ?? 0).toBeLessThan(8192)

      // All 3 Douyin tools are mounted in ctx.tools.
      const toolNames = root.tools.getAll().map((t) => t.name).sort()
      expect(toolNames).toEqual(['douyin_auth', 'douyin_cli', 'douyin_status'])

      // System prompt fallback context is registered as required context `douyin:cli`.
      const assembly = await root.systemPrompt.assemble({})
      const douyinCtx = assembly.contexts.find((c) => c.name === 'douyin:cli')
      expect(douyinCtx?.text).toContain(fakeBin)

      await root.fiber.dispose()
    })
  })

  it('registers with CliAccounts cleanly when mounted alongside DSH 0.2.3+ connector host services', async () => {
    await withTempDir(async (dir) => {
      const binDir = join(dir, 'bin')
      await mkdir(binDir, { recursive: true })
      const fakeBin = join(binDir, process.platform === 'win32' ? 'douyin-open-cli.exe' : 'douyin-open-cli')
      await writeFile(fakeBin, '#!/bin/sh\necho "{}"\n', 'utf8')
      if (process.platform !== 'win32') await chmod(fakeBin, 0o755)

      const root = new Context()
      await root.plugin(TestSessionProjections)
      await root.plugin(SystemPrompt)
      await root.plugin(SkillRegistry)
      await root.plugin(ToolsService)
      installTestToolRoot(root)
      await root.plugin(TestSubprocessRuntime)
      await root.plugin(CliAccounts)

      await root.plugin(DouyinPlugin, {
        installMode: 'system',
        binDir,
        configDir: join(dir, 'cfg'),
        loginTimeoutSeconds: 180,
        toolTimeoutMs: 30_000,
      })

      await new Promise((r) => setTimeout(r, 30))

      const assembly = await root.systemPrompt.assemble({})
      const douyinContexts = assembly.contexts.filter((c) => c.name === 'douyin:cli')
      expect(douyinContexts.length).toBeLessThanOrEqual(1)

      await root.fiber.dispose()
    })
  })

  it('satisfies DSH plugin metadata, pure SVG artwork, locale, and skill constraints', async () => {
    const repoRoot = resolve('.')
    const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as {
      name: string
      private?: boolean
      main: string
      types: string
      scripts: Record<string, string>
      dsh?: { bundle?: { patch?: string } }
      engines?: { dsh?: string }
    }

    expect(pkg.private).toBeUndefined()
    expect(pkg.main).toBe('lib/index.js')
    expect(pkg.types).toBe('lib/types/index.d.ts')
    expect(pkg.scripts['prepare']).toBeUndefined()
    expect(pkg.scripts['postinstall']).toBeUndefined()
    expect(pkg.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(pkg.engines?.dsh).toContain('0.2.2-rc.1')
    expect(pkg.engines?.dsh).toContain('0.2.3-alpha.1')

    for (const rel of ['icon.svg', 'docs/preview.svg', 'docs/preview.zh.svg']) {
      const svg = await readFile(join(repoRoot, rel), 'utf8')
      expect(svg).not.toMatch(/<(text|style|foreignObject|script|image)\b/i)
    }

    const skillMd = await readFile(join(repoRoot, 'skills/douyin/SKILL.md'), 'utf8')
    expect(Buffer.byteLength(skillMd, 'utf8')).toBeLessThan(8192)
    expect(skillMd).toContain('references/auth.md')
    expect(skillMd).toContain('references/avatar.md')

    const enLocale = JSON.parse(await readFile(join(repoRoot, 'locale/en.json'), 'utf8')) as {
      meta: { title: string; description: string; detail: string }
    }
    const zhLocale = JSON.parse(await readFile(join(repoRoot, 'locale/zh.json'), 'utf8')) as {
      meta: { title: string; description: string; detail: string }
    }
    expect(enLocale.meta.detail).toBe('docs/DETAIL.md')
    expect(zhLocale.meta.detail).toBe('docs/DETAIL.zh.md')
  })
})
