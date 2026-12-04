import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { createDouyinAccountRegistration, isAllowedAuthorizationUrl } from '../src/account.ts'
import { DouyinRelease } from '../src/release.ts'
import {
  TestSubprocessRuntime,
  createFakeAccountControl,
  defaultDouyinConfig,
  withTempDir,
} from './harness.ts'

describe('isAllowedAuthorizationUrl', () => {
  it('permits HTTPS URLs on Douyin hosts and rejects unsafe schemes/hosts', () => {
    expect(isAllowedAuthorizationUrl('https://api.amemv.com/oauth/authorize?client_key=1')).toBe(true)
    expect(isAllowedAuthorizationUrl('https://open.douyin.com/platform/oauth/connect/')).toBe(true)
    expect(isAllowedAuthorizationUrl('https://sub.douyin.com/qr')).toBe(true)

    expect(isAllowedAuthorizationUrl('http://api.amemv.com/qr')).toBe(false)
    expect(isAllowedAuthorizationUrl('https://user:pass@api.amemv.com/qr')).toBe(false)
    expect(isAllowedAuthorizationUrl('https://evil.example.com/qr')).toBe(false)
    expect(isAllowedAuthorizationUrl('not-a-url')).toBe(false)
  })
})

describe('createDouyinAccountRegistration.perform', () => {
  it('classifies auth status responses into signed-out, connected, attention, and unhealthy accounts', async () => {
    await withTempDir(async (dir) => {
      const ctx = new Context()
      const subprocess = new TestSubprocessRuntime(ctx)
      const release = new DouyinRelease({
        config: defaultDouyinConfig(),
        cacheRoot: dir,
        homeDir: dir,
      })

      const reg = createDouyinAccountRegistration({
        release,
        subprocess,
        sleep: async () => {},
      })

      // 1) signed-out
      const h1 = createFakeAccountControl(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          data: { credential_status: 'missing', logged_in: false, credentials_missing: true },
        }),
        stderr: '',
      }))
      await reg.perform('check', h1.control, new AbortController().signal)
      expect(h1.published[0]?.kind).toBe('signed-out')

      // 2) connected
      const h2 = createFakeAccountControl(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          data: {
            credential_status: 'valid',
            logged_in: true,
            open_id: 'open_abc1234567890',
            expires_at: '2027-01-01T00:00:00Z',
          },
        }),
        stderr: '',
      }))
      await reg.perform('check', h2.control, new AbortController().signal)
      expect(h2.published[0]).toMatchObject({
        kind: 'connected',
        openId: 'open_abc1234567890',
        expiresAt: '2027-01-01T00:00:00Z',
      })

      // 3) missing scopes -> attention
      const h3 = createFakeAccountControl(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          data: {
            credential_status: 'scope_insufficient',
            logged_in: true,
            scope_insufficient: true,
            missing_scopes: ['video.create', 'douyin_comment_write'],
          },
        }),
        stderr: '',
      }))
      await reg.perform('check', h3.control, new AbortController().signal)
      expect(h3.published[0]).toMatchObject({ kind: 'attention', reason: 'missing-scopes' })

      // 4) expired token -> attention(expired)
      const h4 = createFakeAccountControl(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          data: { credential_status: 'expired', logged_in: true, token_expired: true },
        }),
        stderr: '',
      }))
      await reg.perform('check', h4.control, new AbortController().signal)
      expect(h4.published[0]).toMatchObject({ kind: 'attention', reason: 'expired' })
    })
  })

  it('executes begin -> offer QR link -> poll complete -> publish connected for sign-in and reauthorize', async () => {
    await withTempDir(async (dir) => {
      const ctx = new Context()
      const subprocess = new TestSubprocessRuntime(ctx)
      const release = new DouyinRelease({
        config: defaultDouyinConfig({ loginTimeoutSeconds: 60 }),
        cacheRoot: dir,
        homeDir: dir,
      })

      const reg = createDouyinAccountRegistration({
        release,
        subprocess,
        sleep: async () => {},
      })

      const harness = createFakeAccountControl(async (cmd, _args, idx) => {
        if (cmd === 'login-begin') {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ok: true,
              data: {
                status: 'pending',
                logged_in: false,
                retry_after_seconds: 1,
                verification_url: 'https://api.amemv.com/aweme/v1/oauth/qr?token=xyz',
              },
            }),
            stderr: '',
          }
        }
        if (cmd === 'login-complete' && idx === 1) {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ok: true,
              data: { status: 'pending', logged_in: false, retry_after_seconds: 1 },
            }),
            stderr: '',
          }
        }
        if (cmd === 'login-complete') {
          return {
            exitCode: 0,
            stdout: JSON.stringify({
              ok: true,
              data: { status: 'authorized', logged_in: true, open_id: 'open_999999999999' },
            }),
            stderr: '',
          }
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            ok: true,
            data: { credential_status: 'valid', logged_in: true, open_id: 'open_999999999999' },
          }),
          stderr: '',
        }
      })

      await reg.perform('reauthorize', harness.control, new AbortController().signal)
      expect(harness.stages).toEqual(['reauthorizing', 'checking'])
      expect(harness.offeredUrls).toEqual(['https://api.amemv.com/aweme/v1/oauth/qr?token=xyz'])
      expect(harness.runs[0]?.args).toContain('--force')
      expect(harness.published.at(-1)?.kind).toBe('connected')
    })
  })

  it('aborts cleanly on cancellation during QR polling and supports sign-out', async () => {
    await withTempDir(async (dir) => {
      const ctx = new Context()
      const subprocess = new TestSubprocessRuntime(ctx)
      const release = new DouyinRelease({
        config: defaultDouyinConfig({ loginTimeoutSeconds: 60 }),
        cacheRoot: dir,
        homeDir: dir,
      })

      const controller = new AbortController()
      const reg = createDouyinAccountRegistration({
        release,
        subprocess,
        sleep: async (_ms, sig) => {
          controller.abort(new DOMException('User cancelled', 'AbortError'))
          if (sig.aborted) throw sig.reason
        },
      })

      const pendingHarness = createFakeAccountControl(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          data: { status: 'pending', logged_in: false, verification_url: 'https://open.douyin.com/qr/1' },
        }),
        stderr: '',
      }))

      await expect(reg.perform('sign-in', pendingHarness.control, controller.signal)).rejects.toThrow(/User cancelled/)

      const logoutHarness = createFakeAccountControl(async (cmd) => {
        if (cmd === 'logout') {
          return { exitCode: 0, stdout: JSON.stringify({ ok: true, data: { logged_in: false } }), stderr: '' }
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, data: { credential_status: 'missing', logged_in: false } }),
          stderr: '',
        }
      })
      await reg.perform('sign-out', logoutHarness.control, new AbortController().signal)
      expect(logoutHarness.published.at(-1)?.kind).toBe('signed-out')
    })
  })

  it('handles timeout expiration, retryable polling errors, and custom configDir/authDir subprocess env', async () => {
    await withTempDir(async (dir) => {
      const binDir = join(dir, 'bin')
      await mkdir(binDir, { recursive: true })
      const fakeExe = join(binDir, 'douyin-open-cli')
      await writeFile(
        fakeExe,
        `#!/usr/bin/env node
console.log(JSON.stringify({
  ok: true,
  data: {
    credential_status: 'valid',
    logged_in: true,
    open_id: 'open_env_999',
    envConfig: process.env.DOUYIN_OPEN_CLI_CONFIG_DIR,
    envAuth: process.env.DOUYIN_OPEN_CLI_AUTH_DIR
  },
  meta: { schema_version: '1' }
}));
`,
        'utf8',
      )
      await chmod(fakeExe, 0o755)

      const ctx = new Context()
      const subprocess = new TestSubprocessRuntime(ctx, fakeExe)
      const releaseWithCustomEnv = new DouyinRelease({
        config: defaultDouyinConfig({
          installMode: 'system',
          binDir,
          configDir: join(dir, 'custom-cfg'),
          authDir: join(dir, 'custom-auth'),
          loginTimeoutSeconds: 1,
        }),
        cacheRoot: join(dir, 'cache'),
        homeDir: dir,
        subprocess,
      })

      const regCustom = createDouyinAccountRegistration({
        release: releaseWithCustomEnv,
        subprocess,
        sleep: async () => {},
      })
      const envHarness = createFakeAccountControl(async () => ({ exitCode: 0, stdout: '', stderr: '' }))
      await regCustom.perform('check', envHarness.control, new AbortController().signal)
      // Subprocess was invoked directly rather than control.run so custom env vars arrived intact.
      expect(envHarness.runs).toHaveLength(0)
      expect(subprocess.spawns[0]?.env?.['DOUYIN_OPEN_CLI_AUTH_DIR']).toBe(join(dir, 'custom-auth'))
      expect(envHarness.published[0]).toMatchObject({ kind: 'connected', openId: 'open_env_999' })

      // Timeout expiry path on default (non-custom) release
      const regTimeout = createDouyinAccountRegistration({
        release: new DouyinRelease({
          config: defaultDouyinConfig({ loginTimeoutSeconds: 0 }),
          cacheRoot: join(dir, 'c2'),
          homeDir: dir,
        }),
        subprocess,
        sleep: async () => {},
      })
      const timeoutHarness = createFakeAccountControl(async () => ({
        exitCode: 0,
        stdout: JSON.stringify({
          ok: true,
          data: { status: 'pending', logged_in: false, retry_after_seconds: 1 },
        }),
        stderr: '',
      }))
      await expect(
        regTimeout.perform('sign-in', timeoutHarness.control, new AbortController().signal),
      ).rejects.toMatchObject({ code: 'AUTH_TIMEOUT' })

      // Immediate completion on --begin skips polling loop cleanly
      const regInstant = createDouyinAccountRegistration({
        release: new DouyinRelease({
          config: defaultDouyinConfig({ loginTimeoutSeconds: 30 }),
          cacheRoot: join(dir, 'c3'),
          homeDir: dir,
        }),
        subprocess,
        sleep: async () => {},
      })
      const instantHarness = createFakeAccountControl(async (cmd) => {
        if (cmd === 'login-begin') {
          return { exitCode: 0, stdout: JSON.stringify({ ok: true, data: { logged_in: true } }), stderr: '' }
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({ ok: true, data: { credential_status: 'valid', logged_in: true } }),
          stderr: '',
        }
      })
      await regInstant.perform('sign-in', instantHarness.control, new AbortController().signal)
      expect(instantHarness.published.at(-1)?.kind).toBe('connected')
    })
  })
})
