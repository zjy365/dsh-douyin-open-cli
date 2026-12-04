import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CliOperationControl, CliAccountView } from '@deepseek-ai/dsh-cli-account/types'
import { Context } from '@deepseek-ai/cordis'
import {
  SubprocessRuntime,
  type SubprocessHandle,
  type SubprocessOutcome,
  type SubprocessOutputRead,
  type SubprocessSpawnSpec,
  type SubprocessTerminalEnvironment,
  type SubprocessTerminalHandle,
  type SubprocessTerminalSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { zipSync } from 'fflate'
import * as tar from 'tar'
import type {
  DouyinAccount,
  DouyinAccountPhase,
  DouyinCommandId,
  DouyinConfig,
  DouyinOperationKind,
} from '../src/types.ts'

export async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'douyin-plugin-test-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export function defaultDouyinConfig(overrides: Partial<DouyinConfig> = {}): DouyinConfig {
  return {
    installMode: 'auto',
    loginTimeoutSeconds: 30,
    toolTimeoutMs: 10_000,
    ...overrides,
  }
}

export interface FakeArchiveResult {
  readonly buffer: Buffer
  readonly sha256: string
  readonly bytes: number
}

/** Build a real `.tar.gz` or `.zip` matching the Douyin CLI layout. */
export async function buildTestArchive(options: {
  readonly kind: 'tar.gz' | 'zip'
  readonly executableName: string
  readonly binaryContent?: string
  readonly extraEntries?: Readonly<Record<string, string>>
}): Promise<FakeArchiveResult> {
  const binBody = options.binaryContent ?? '#!/usr/bin/env node\nconsole.log("{}")\n'
  const entries: Record<string, string> = {
    [options.executableName]: binBody,
    'skills/douyin-open-cli/SKILL.md': '# upstream\n',
    'skills/douyin-open-cli/references/auth.md': '# auth ref\n',
    'skills/douyin-open-cli/references/video/read.md': '# video ref\n',
    ...options.extraEntries,
  }

  let buffer: Buffer
  if (options.kind === 'zip') {
    const encoded: Record<string, Uint8Array> = {}
    for (const [k, v] of Object.entries(entries)) {
      encoded[k] = Buffer.from(v, 'utf8')
    }
    buffer = Buffer.from(zipSync(encoded))
  } else {
    buffer = await withTempDir(async (stage) => {
      for (const [rel, body] of Object.entries(entries)) {
        const dest = join(stage, ...rel.split('/'))
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, body, 'utf8')
      }
      await chmod(join(stage, options.executableName), 0o755)
      const outTgz = join(stage, '..', `test-${Date.now()}.tar.gz`)
      try {
        await tar.c({ gzip: true, cwd: stage, file: outTgz }, Object.keys(entries))
        const { readFile } = await import('node:fs/promises')
        return await readFile(outTgz)
      } finally {
        await rm(outTgz, { force: true }).catch((_ignored) => {})
      }
    })
  }

  const sha256 = createHash('sha256').update(buffer).digest('hex')
  return { buffer, sha256, bytes: buffer.byteLength }
}

/** Real child-process-backed SubprocessRuntime test double for end-to-end runner/tool/plugin tests. */
export class TestSubprocessRuntime extends SubprocessRuntime {
  readonly spawns: SubprocessSpawnSpec[] = []
  private readonly overrideExecutable: string | undefined

  constructor(ctx: Context, overrideExecutable?: string) {
    super(ctx)
    this.overrideExecutable = overrideExecutable
  }

  override async resolveExecutable(command: string): Promise<string> {
    if (this.overrideExecutable !== undefined) return this.overrideExecutable
    throw new Error(`Executable not found: ${command}`)
  }

  override async terminalEnvironment(): Promise<SubprocessTerminalEnvironment> {
    return { platform: process.platform === 'win32' ? 'windows' : 'posix', defaultShell: 'zsh' }
  }

  override spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    this.spawns.push(spec)
    const [exe, ...args] = spec.argv
    if (!exe) throw new Error('Empty argv')

    const child: ChildProcess = spawn(exe, args, {
      cwd: spec.cwd,
      env: spec.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stdoutBuf = Buffer.alloc(0)
    let stderrBuf = Buffer.alloc(0)
    const stdoutMax = typeof spec.stdio.stdout === 'object' ? spec.stdio.stdout.maxBytes : 1_048_576
    const stderrMax = typeof spec.stdio.stderr === 'object' ? spec.stdio.stderr.maxBytes : 262_144
    let stdoutLossy = false
    let stderrLossy = false

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBuf.byteLength >= stdoutMax) {
        stdoutLossy = true
        return
      }
      const next = Buffer.concat([stdoutBuf, chunk])
      if (next.byteLength > stdoutMax) {
        stdoutBuf = next.subarray(next.byteLength - stdoutMax)
        stdoutLossy = true
      } else {
        stdoutBuf = next
      }
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      const next = Buffer.concat([stderrBuf, chunk])
      if (next.byteLength > stderrMax) {
        stderrBuf = next.subarray(next.byteLength - stderrMax)
        stderrLossy = true
      } else {
        stderrBuf = next
      }
    })

    const onAbort = (): void => {
      child.kill('SIGTERM')
    }
    spec.signal?.addEventListener('abort', onAbort, { once: true })

    const done = new Promise<SubprocessOutcome>((resolve, reject) => {
      child.on('error', (err) => {
        spec.signal?.removeEventListener('abort', onAbort)
        reject(err)
      })
      child.on('close', (exitCode, signal) => {
        spec.signal?.removeEventListener('abort', onAbort)
        resolve({ exitCode, signal })
      })
    })

    return {
      stdin: undefined,
      stdout: undefined,
      stderr: undefined,
      control: undefined,
      collected: {
        stdout: {
          readFrom(fromByte: number): SubprocessOutputRead {
            const text = stdoutBuf.subarray(fromByte).toString('utf8')
            return { text, nextOffset: stdoutBuf.byteLength, lossy: stdoutLossy }
          },
        },
        stderr: {
          readFrom(fromByte: number): SubprocessOutputRead {
            const text = stderrBuf.subarray(fromByte).toString('utf8')
            return { text, nextOffset: stderrBuf.byteLength, lossy: stderrLossy }
          },
        },
      },
      done,
      async terminate(): Promise<void> {
        child.kill('SIGTERM')
      },
      async waitForExit(): Promise<boolean> {
        await done
        return true
      },
    }
  }

  override async spawnTerminal(_spec: SubprocessTerminalSpawnSpec): Promise<SubprocessTerminalHandle> {
    throw new Error('Not used in tests')
  }
}

export interface FakeControlHarness {
  readonly stages: (DouyinAccountPhase | 'checking')[]
  readonly offeredUrls: string[]
  readonly published: DouyinAccount[]
  readonly runs: { command: DouyinCommandId; args: readonly string[] }[]
  readonly control: CliOperationControl<DouyinAccount, DouyinAccountPhase, DouyinCommandId>
}

export function createFakeAccountControl(
  handler: (
    command: DouyinCommandId,
    args: readonly string[],
    callIndex: number,
  ) => Promise<{ exitCode: number | null; stdout: string; stderr: string }>,
): FakeControlHarness {
  const stages: (DouyinAccountPhase | 'checking')[] = []
  const offeredUrls: string[] = []
  const published: DouyinAccount[] = []
  const runs: { command: DouyinCommandId; args: readonly string[] }[] = []

  const control: CliOperationControl<DouyinAccount, DouyinAccountPhase, DouyinCommandId> = {
    stage(phase) {
      stages.push(phase)
    },
    offer(url) {
      offeredUrls.push(url)
      return url.startsWith('https://')
    },
    async run(command, args) {
      const idx = runs.length
      runs.push({ command, args })
      return await handler(command, args, idx)
    },
    publish(account) {
      published.push(account)
    },
  }

  return { stages, offeredUrls, published, runs, control }
}

export function makeView(
  partial: Partial<CliAccountView<DouyinAccount, DouyinOperationKind, DouyinAccountPhase, DouyinCommandId>>,
): CliAccountView<DouyinAccount, DouyinOperationKind, DouyinAccountPhase, DouyinCommandId> {
  return {
    account: { kind: 'signed-out' },
    ...partial,
  }
}
