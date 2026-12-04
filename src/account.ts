/**
 * Douyin Open CLI Plugins page account registration (`ctx.cliAccounts`) and QR login polling.
 *
 * @module dsh-douyin-open-cli/account
 */

import type { CliCommandResult } from '@deepseek-ai/dsh-cli-account'
import type {
  CliAccountRegistration,
  CliOperationControl,
} from '@deepseek-ai/dsh-cli-account/types'
import { scrubbedParentEnv, type SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import { DOUYIN_DICTIONARIES } from './locales.ts'
import { douyinCopy, douyinOperations, douyinPresentAccount } from './presentation.ts'
import { DOUYIN_RELEASE, type DouyinRelease } from './release.ts'
import {
  DouyinCliError,
  accountFromCredentialStatus,
  accountFromStatusOutput,
  parseCliEnvelope,
  parseCredentialStatusData,
  parseLoginFlowData,
} from './runner.ts'
import {
  DOUYIN_AUTH_HOSTS,
  DOUYIN_CLI_PRODUCT,
  DOUYIN_CLI_PROGRAM,
  DOUYIN_PLUGIN_NAME,
  DOUYIN_SHORT_NAME,
  type DouyinAccount,
  type DouyinAccountPhase,
  type DouyinCommandId,
  type DouyinDictionaryKey,
  type DouyinOperationKind,
} from './types.ts'

const AUTH_HOST_SET: ReadonlySet<string> = new Set(DOUYIN_AUTH_HOSTS)
const DEFAULT_POLL_INTERVAL_SECONDS = 2

/** Validate that a QR authorization URL is HTTPS and hosted on one of Douyin's allowed domains. */
export function isAllowedAuthorizationUrl(rawUrl: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch (_malformed) {
    return false
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
    return false
  }
  const host = parsed.hostname.toLowerCase()
  return DOUYIN_AUTH_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
}

/** Sleep until `ms` elapses or `signal` aborts, rejecting with the abort reason on cancellation. */
export function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'),
    )
  }
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Options accepted by {@link createDouyinAccountRegistration}. */
export interface DouyinAccountRegistrationOptions {
  readonly release: DouyinRelease
  readonly subprocess: SubprocessRuntime
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

async function runCliCommandForAccount(
  commandId: DouyinCommandId,
  args: readonly string[],
  control: CliOperationControl<DouyinAccount, DouyinAccountPhase, DouyinCommandId>,
  release: DouyinRelease,
  subprocess: SubprocessRuntime,
  signal: AbortSignal,
  awaitsUser = false,
): Promise<CliCommandResult> {
  // When custom configDir/authDir/channel env vars must reach the child process, spawn via
  // `ctx.subprocess` because `CliOperationControl.run` does not accept custom env overrides.
  const hasCustomEnv = release.config.configDir !== undefined || release.authDir !== undefined
  if (!hasCustomEnv) {
    return await control.run(commandId, args, signal, awaitsUser ? { awaitsUser: true } : undefined)
  }

  const executable =
    (await release.findExistingExecutable(signal)) ?? (await release.install(signal))
  const timeoutSignal = AbortSignal.timeout(awaitsUser ? 600_000 : release.config.toolTimeoutMs)
  const combinedSignal = AbortSignal.any([signal, timeoutSignal])
  const handle = subprocess.spawn({
    argv: [executable, ...args],
    cwd: process.cwd(),
    stdio: {
      stdin: 'ignore',
      stdout: { maxBytes: 1_048_576 },
      stderr: { maxBytes: 4096 },
    },
    graceMs: 3_000,
    signal: combinedSignal,
    env: {
      ...scrubbedParentEnv(),
      ...release.envForProcess(),
    },
  })
  const outcome = await handle.done
  if (signal.aborted) {
    throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
  }
  if (timeoutSignal.aborted) {
    throw new DouyinCliError(`Douyin command ${commandId} timed out`, 'EXECUTION_FAILED')
  }
  if (outcome.signal !== null) {
    throw new DouyinCliError(`Douyin command ${commandId} terminated by signal ${outcome.signal}`, 'EXECUTION_FAILED')
  }
  return {
    exitCode: outcome.exitCode,
    stdout: handle.collected.stdout?.readFrom(0).text ?? '',
    stderr: handle.collected.stderr?.readFrom(0).text ?? '',
  }
}

/** Check `auth status` and publish the resulting {@link DouyinAccount} snapshot. */
async function checkAndPublishAccount(
  control: CliOperationControl<DouyinAccount, DouyinAccountPhase, DouyinCommandId>,
  release: DouyinRelease,
  subprocess: SubprocessRuntime,
  signal: AbortSignal,
): Promise<DouyinAccount> {
  await release.syncChannel()
  const result = await runCliCommandForAccount(
    'status',
    ['auth', 'status', '--output', 'json'],
    control,
    release,
    subprocess,
    signal,
  )
  const account = accountFromStatusOutput(result.exitCode, result.stdout, result.stderr)
  control.publish(account)
  return account
}

/** Build the complete `CliAccountRegistration` for `ctx.cliAccounts.register(...)`. */
export function createDouyinAccountRegistration(
  options: DouyinAccountRegistrationOptions,
): CliAccountRegistration<
  DouyinAccount,
  DouyinOperationKind,
  DouyinAccountPhase,
  DouyinCommandId,
  DouyinDictionaryKey
> {
  const { release, subprocess } = options
  const sleep = options.sleep ?? sleepWithSignal

  const cli = {
    product: DOUYIN_CLI_PRODUCT,
    program: DOUYIN_CLI_PROGRAM,
    get executable(): string {
      return release.executable
    },
  }

  return {
    name: DOUYIN_SHORT_NAME,
    packageName: DOUYIN_PLUGIN_NAME,
    cli,
    prepare: {
      phase: 'preparing',
      unprepared: { kind: 'not-installed' },
      ready: () => release.ready(),
      run: async (signal) => {
        await release.install(signal)
      },
    },
    account: { kind: 'signed-out' },
    check: 'check',
    cancellable: ['preparing', 'authorizing', 'reauthorizing'],
    authorizationHosts: [...AUTH_HOST_SET],
    dictionaries: DOUYIN_DICTIONARIES,
    operations: douyinOperations,
    copy: douyinCopy,
    present: douyinPresentAccount,
    async perform(kind, control, signal) {
      switch (kind) {
        case 'check': {
          await checkAndPublishAccount(control, release, subprocess, signal)
          return
        }

        case 'sign-in':
        case 'reauthorize': {
          const isReauth = kind === 'reauthorize'
          control.stage(isReauth ? 'reauthorizing' : 'authorizing')
          await release.syncChannel()

          const beginArgs = ['auth', 'login', '--begin', '--output', 'json', ...(isReauth ? ['--force'] : [])]
          const beginResult = await runCliCommandForAccount(
            'login-begin',
            beginArgs,
            control,
            release,
            subprocess,
            signal,
            true,
          )
          const beginEnvelope = parseCliEnvelope(beginResult.stdout)
          if (!beginEnvelope.ok) {
            throw new DouyinCliError(
              beginEnvelope.error.message || 'Failed to initiate Douyin QR authorization.',
              'AUTH_REQUIRED',
            )
          }

          const beginData = parseLoginFlowData(beginEnvelope.data)
          if (beginData.verificationUrl !== undefined && isAllowedAuthorizationUrl(beginData.verificationUrl)) {
            control.offer(beginData.verificationUrl)
          }

          if (beginData.loggedIn) {
            control.stage('checking')
            await checkAndPublishAccount(control, release, subprocess, signal)
            return
          }

          const deadlineMs = Date.now() + release.config.loginTimeoutSeconds * 1000
          let delayMs =
            Math.max(1, beginData.retryAfterSeconds ?? beginData.intervalSeconds ?? DEFAULT_POLL_INTERVAL_SECONDS) *
            1000

          while (Date.now() < deadlineMs) {
            const remainingMs = deadlineMs - Date.now()
            await sleep(Math.min(delayMs, Math.max(0, remainingMs)), signal)

            const pollResult = await runCliCommandForAccount(
              'login-complete',
              ['auth', 'login', '--complete', '--output', 'json'],
              control,
              release,
              subprocess,
              signal,
              true,
            )
            const pollEnvelope = parseCliEnvelope(pollResult.stdout)
            if (!pollEnvelope.ok) {
              if (pollEnvelope.error.retryable === true) {
                delayMs = DEFAULT_POLL_INTERVAL_SECONDS * 1000
                continue
              }
              throw new DouyinCliError(
                pollEnvelope.error.message || 'Douyin authorization failed.',
                'AUTH_REQUIRED',
              )
            }

            const pollData = parseLoginFlowData(pollEnvelope.data)
            if (pollData.loggedIn) {
              control.stage('checking')
              await checkAndPublishAccount(control, release, subprocess, signal)
              return
            }
            if (pollData.verificationUrl !== undefined && isAllowedAuthorizationUrl(pollData.verificationUrl)) {
              control.offer(pollData.verificationUrl)
            }
            if (pollData.status !== undefined && pollData.status !== 'pending' && pollData.status !== 'authorized') {
              throw new DouyinCliError(
                `Douyin QR login ended in unexpected status "${pollData.status}".`,
                'AUTH_REQUIRED',
              )
            }
            delayMs =
              Math.max(1, pollData.retryAfterSeconds ?? pollData.intervalSeconds ?? DEFAULT_POLL_INTERVAL_SECONDS) *
              1000
          }

          throw new DouyinCliError(
            `Douyin QR authorization timed out after ${release.config.loginTimeoutSeconds}s (release ${DOUYIN_RELEASE.version}).`,
            'AUTH_TIMEOUT',
          )
        }

        case 'sign-out': {
          control.stage('checking')
          await release.syncChannel()
          const logoutResult = await runCliCommandForAccount(
            'logout',
            ['auth', 'logout', '--output', 'json'],
            control,
            release,
            subprocess,
            signal,
          )
          const logoutEnvelope = parseCliEnvelope(logoutResult.stdout)
          if (!logoutEnvelope.ok) {
            throw new DouyinCliError(
              logoutEnvelope.error.message || 'Douyin sign-out failed.',
              'EXECUTION_FAILED',
            )
          }

          const statusResult = await runCliCommandForAccount(
            'status',
            ['auth', 'status', '--output', 'json'],
            control,
            release,
            subprocess,
            signal,
          )
          const envelope = parseCliEnvelope(statusResult.stdout)
          if (envelope.ok) {
            control.publish(accountFromCredentialStatus(parseCredentialStatusData(envelope.data)))
          } else {
            control.publish({ kind: 'signed-out' })
          }
          return
        }

        default:
          return assertNever(kind, 'createDouyinAccountRegistration.perform')
      }
    },
  }
}
