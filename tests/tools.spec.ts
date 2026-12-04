import { chmod, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { describe, expect, it } from 'vitest'
import { DouyinRelease } from '../src/release.ts'
import { isWriteCommand, prepareDouyinInvocation } from '../src/runner.ts'
import { createDouyinTools, type DouyinAccountHandleRef } from '../src/tools.ts'
import {
  TestSubprocessRuntime,
  defaultDouyinConfig,
  withTempDir,
} from './harness.ts'

async function writeFakeCliScript(dir: string): Promise<string> {
  const scriptPath = join(dir, 'douyin-open-cli')
  const statePath = join(dir, 'cli-state.json')
  await writeFile(
    statePath,
    JSON.stringify({ loggedIn: false, calls: [] }),
    'utf8',
  )
  await writeFile(
    scriptPath,
    `#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const stateFile = ${JSON.stringify(statePath)};
const state = JSON.parse(readFileSync(stateFile, 'utf8'));

let dataPayload = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--data' && args[i + 1]?.startsWith('@')) {
    const buf = readFileSync(args[i + 1].slice(1));
    // Verify no UTF-8 BOM (0xEF 0xBB 0xBF)
    const hasBom = buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF;
    dataPayload = { raw: buf.toString('utf8'), hasBom, envChannel: process.env.DOUYIN_OPEN_CLI_CHANNEL };
  }
}
state.calls.push({ args, dataPayload, env: { channel: process.env.DOUYIN_OPEN_CLI_CHANNEL, authDir: process.env.DOUYIN_OPEN_CLI_AUTH_DIR } });

if (args[0] === 'auth' && args[1] === 'status') {
  writeFileSync(stateFile, JSON.stringify(state));
  console.log(JSON.stringify({
    ok: true,
    data: state.loggedIn
      ? { credential_status: 'valid', logged_in: true, open_id: 'open_test_123456', expires_at: '2027-01-01T00:00:00Z', missing_scopes: [] }
      : { credential_status: 'missing', logged_in: false, credentials_missing: true, reauthorization_required: true, missing_scopes: ['video.create'] },
    meta: { schema_version: '1' }
  }));
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'login' && args.includes('--begin')) {
  writeFileSync(stateFile, JSON.stringify(state));
  console.log(JSON.stringify({
    ok: true,
    data: { status: 'pending', logged_in: false, retry_after_seconds: 1, verification_url: 'https://api.amemv.com/qr/demo', qr_image_path: '/tmp/qr.png' },
    meta: { schema_version: '1' }
  }));
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'login' && args.includes('--complete')) {
  state.loggedIn = true;
  writeFileSync(stateFile, JSON.stringify(state));
  console.log(JSON.stringify({
    ok: true,
    data: { status: 'authorized', logged_in: true, open_id: 'open_test_123456' },
    meta: { schema_version: '1' }
  }));
  process.exit(0);
}

if (args[0] === 'auth' && args[1] === 'logout') {
  state.loggedIn = false;
  writeFileSync(stateFile, JSON.stringify(state));
  console.log(JSON.stringify({ ok: true, data: { logged_in: false }, meta: { schema_version: '1' } }));
  process.exit(0);
}

if (args[0] === 'self' && args[1] === 'update' && args.includes('--check')) {
  writeFileSync(stateFile, JSON.stringify(state));
  console.log(JSON.stringify({ ok: true, data: { current_version: '1.0.1', latest_version: '1.0.1', update_available: false, updated: false }, meta: { schema_version: '1' } }));
  process.exit(0);
}

if (args[0] === 'video' && args[1] === 'list' && !state.loggedIn) {
  writeFileSync(stateFile, JSON.stringify(state));
  console.log(JSON.stringify({ ok: false, error: { code: 'AUTH_REQUIRED', message: 'Login required' }, meta: { schema_version: '1' } }));
  process.exit(1);
}

writeFileSync(stateFile, JSON.stringify(state));
console.log(JSON.stringify({
  ok: true,
  data: { command: args.slice(0, 2), dataPayload, dryRun: args.includes('--dry-run'), yes: args.includes('--yes') },
  meta: { schema_version: '1' }
}));
`,
    'utf8',
  )
  await chmod(scriptPath, 0o755)
  return scriptPath
}

describe('prepareDouyinInvocation and write guardrails', () => {
  it('classifies write vs read subcommands accurately', () => {
    expect(isWriteCommand(['video', 'list'], [])).toBe(false)
    expect(isWriteCommand(['video', 'get'], [])).toBe(false)
    expect(isWriteCommand(['comment', 'reply-list'], [])).toBe(false)
    expect(isWriteCommand(['self', 'update'], ['--check'])).toBe(false)
    expect(isWriteCommand(['self', 'update'], [])).toBe(true)

    expect(isWriteCommand(['video', 'publish'], [])).toBe(true)
    expect(isWriteCommand(['comment', 'reply'], [])).toBe(true)
    expect(isWriteCommand(['avatar', 'biz', 'runtime', 'update'], [])).toBe(true)
    expect(isWriteCommand(['high-code-avatar', 'code', 'upload'], [])).toBe(true)
  })

  it('blocks unsafe flags, im_group_chat, blocking auth login, and unconfirmed writes', () => {
    expect(() =>
      prepareDouyinInvocation({ command: ['video', 'list'], args: ['--debug-unsafe'] }),
    ).toThrow(/--debug-unsafe/)

    expect(() =>
      prepareDouyinInvocation({ command: ['auth', 'login'] }),
    ).toThrow(/Blocking "auth login"/)

    expect(() =>
      prepareDouyinInvocation({ command: ['avatar', 'biz', 'activate'], args: ['--biz-id', 'im_group_chat'], yes: true }),
    ).toThrow(/im_group_chat/)

    expect(() =>
      prepareDouyinInvocation({
        command: ['avatar', 'biz', 'runtime', 'update'],
        data: { biz_id: 'im_group_chat' },
        yes: true,
      }),
    ).toThrow(/im_group_chat/)

    expect(() =>
      prepareDouyinInvocation({ command: ['video', 'publish'], args: ['--title', 'demo'] }),
    ).toThrow(/dryRun: true/)

    const preview = prepareDouyinInvocation({
      command: ['video', 'publish'],
      args: ['--title', 'demo'],
      dryRun: true,
    })
    expect(preview.argv).toContain('--dry-run')
    expect(preview.argv).toContain('--output')

    const confirmed = prepareDouyinInvocation({
      command: ['comment', 'reply'],
      data: { item_id: '123', content: 'hi' },
      yes: true,
    })
    expect(confirmed.argv).toContain('--yes')
    expect(confirmed.dataPayload).toBe('{"item_id":"123","content":"hi"}')

    const selfCheck = prepareDouyinInvocation({
      command: ['self', 'update'],
      args: ['--check'],
    })
    expect(selfCheck.argv).toEqual(['self', 'update', '--check'])
    expect(selfCheck.argv).not.toContain('--output')
  })
})

describe('Douyin tool execution end-to-end', () => {
  it('runs douyin_status, douyin_auth, and douyin_cli cleanly against a spawned CLI process', async () => {
    await withTempDir(async (dir) => {
      const cliBin = await writeFakeCliScript(dir)
      const ctx = new Context()
      const subprocess = new TestSubprocessRuntime(ctx, cliBin)
      const release = new DouyinRelease({
        config: defaultDouyinConfig({
          installMode: 'system',
          binDir: dir,
          channel: 'kaka',
          configDir: join(dir, 'cfg'),
          authDir: join(dir, 'auth'),
        }),
        cacheRoot: join(dir, 'cache'),
        homeDir: dir,
        subprocess,
      })

      const publishedAccounts: string[] = []
      const accountHandleRef: DouyinAccountHandleRef = {
        current: {
          snapshot: () => ({ account: { kind: 'signed-out' } }),
          publish(account) {
            publishedAccounts.push(account.kind)
          },
          refresh() {},
          async dispose() {},
        },
      }

      const [statusTool, authTool, cliTool] = createDouyinTools({
        release,
        subprocess,
        accountHandleRef,
        sleep: async () => {},
      })
      const exec: ToolRunContext = {
        callId: 'call-1' as never,
        rootCallId: 'call-1' as never,
        token: Symbol('token') as never,
        name: 'douyin_tool',
        arguments: {},
        signal: new AbortController().signal,
        deferContext: () => {},
        concludeTurn: () => {},
      }

      // 1) Initial status check: logged out + self update check
      const st1 = (await statusTool!.execute({ checkUpdate: true }, exec)) as Record<string, unknown>
      expect(st1['installed']).toBe(true)
      expect(st1['loggedIn']).toBe(false)
      expect(st1['channel']).toBe('kaka')
      expect(st1['updateCheck']).toMatchObject({ currentVersion: '1.0.1', updateAvailable: false })

      // 2) Calling video list before login returns structured AUTH_REQUIRED HarnessError
      await expect(cliTool!.execute({ command: ['video', 'list'] }, exec)).rejects.toMatchObject({
        code: 'AUTH_REQUIRED',
      })

      // 3) QR begin + complete synchronizes Plugins UI card to connected
      const begin = (await authTool!.execute({ action: 'begin' }, exec)) as Record<string, unknown>
      expect(begin['verificationUrl']).toBe('https://api.amemv.com/qr/demo')
      expect(begin['notice']).toContain('QR code')

      const done = (await authTool!.execute({ action: 'complete', timeoutSeconds: 5 }, exec)) as Record<string, unknown>
      expect(done['loggedIn']).toBe(true)
      expect(publishedAccounts).toContain('connected')

      // 4) Run dry-run write with UTF-8 JSON --data without BOM
      const writeRes = (await cliTool!.execute(
        {
          command: ['video', 'publish'],
          args: ['--title', '测试视频'],
          data: { poi_name: '北京', text: 'hello' },
          dryRun: true,
        },
        exec,
      )) as { ok: boolean; dryRun: boolean; data: { dataPayload: { hasBom: boolean; envChannel: string; raw: string } } }

      expect(writeRes.ok).toBe(true)
      expect(writeRes.dryRun).toBe(true)
      expect(writeRes.data.dataPayload.hasBom).toBe(false)
      expect(writeRes.data.dataPayload.envChannel).toBe('kaka')
      expect(JSON.parse(writeRes.data.dataPayload.raw)).toEqual({ poi_name: '北京', text: 'hello' })

      // 5) Logout syncs back to signed-out
      const out = (await authTool!.execute({ action: 'logout' }, exec)) as Record<string, unknown>
      expect(out['loggedIn']).toBe(false)
      expect(publishedAccounts.at(-1)).toBe('signed-out')

      // Channel file synced
      expect(await readFile(join(dir, 'cfg', 'channel'), 'utf8')).toBe('kaka\n')

      // 6) Verify auth status action, pending complete timeout=0, presenters, and concurrency metadata
      const statusAction = (await authTool!.execute({ action: 'status' }, exec)) as Record<string, unknown>
      expect(statusAction['action']).toBe('status')
      expect(statusAction['loggedIn']).toBe(false)

      const pendingComplete = (await authTool!.execute(
        { action: 'complete', timeoutSeconds: 0 },
        exec,
      )) as Record<string, unknown>
      expect(pendingComplete['loggedIn']).toBe(true)

      expect(statusTool!.isConcurrencySafe?.({})).toBe(true)
      expect(authTool!.isConcurrencySafe?.({ action: 'status' })).toBe(true)
      expect(authTool!.isConcurrencySafe?.({ action: 'begin' })).toBe(false)
      expect(cliTool!.isConcurrencySafe?.({ command: ['video', 'list'] })).toBe(true)
      expect(cliTool!.isConcurrencySafe?.({ command: ['comment', 'reply'], dryRun: true })).toBe(true)
      expect(cliTool!.isConcurrencySafe?.({ command: ['comment', 'reply'] })).toBe(false)
      expect(cliTool!.isConcurrencySafe?.({ command: ['auth', 'status'] })).toBe(false)

      expect(statusTool!.presentCall?.({})).toMatchObject({ kind: 'read' })
      expect(statusTool!.presentResult?.({}, { content: [], isError: false })).toMatchObject({ card: 'generic' })
      expect(authTool!.presentCall?.({ action: 'begin' })).toMatchObject({ title: 'Douyin auth: begin' })
      expect(cliTool!.presentCall?.({ command: ['search', 'video'] })).toMatchObject({ kind: 'search' })
      expect(cliTool!.output.render({}, { ok: true })[0]?.type).toBe('text')

      // 7) Status tool reports missing binary gracefully in system mode without crashing
      const missingCtx = new Context()
      const missingSubprocess = new TestSubprocessRuntime(missingCtx)
      const missingRelease = new DouyinRelease({
        config: defaultDouyinConfig({ installMode: 'system', binDir: join(dir, 'absent-bin') }),
        cacheRoot: join(dir, 'c-missing'),
        homeDir: dir,
        subprocess: missingSubprocess,
      })
      const [missingStatusTool] = createDouyinTools({
        release: missingRelease,
        subprocess: missingSubprocess,
      })
      const missingSt = (await missingStatusTool!.execute({}, exec)) as Record<string, unknown>
      expect(missingSt['installed']).toBe(false)
      expect(missingSt['credentialStatus']).toBe('cli_not_installed')
    })
  })
})
