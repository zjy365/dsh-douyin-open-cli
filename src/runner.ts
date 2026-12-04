/**
 * Bounded subprocess execution, JSON envelope parsing, `--data` temp-file handling,
 * and write-safety guardrails for Douyin Open CLI.
 *
 * @module dsh-douyin-open-cli/runner
 */

import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { scrubbedParentEnv, type SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { z } from 'zod'
import type { DouyinRelease } from './release.ts'
import type {
  DouyinAccount,
  DouyinCliEnvelope,
  DouyinCliJsonError,
  DouyinCredentialStatus,
  DouyinErrorCode,
  DouyinLoginFlowData,
  DouyinUpdateCheckData,
} from './types.ts'

const MAX_STDOUT_BYTES = 1_048_576
const MAX_STDERR_BYTES = 262_144
const TERMINATE_GRACE_MS = 3_000

/** Write subcommand prefixes that mutate remote Douyin/Open Platform state unless `--dry-run` is set. */
const WRITE_COMMAND_PREFIXES: readonly (readonly string[])[] = [
  ['video', 'upload'],
  ['video', 'upload-image'],
  ['video', 'publish'],
  ['comment', 'create'],
  ['comment', 'reply'],
  ['avatar', 'create'],
  ['avatar', 'agreement', 'confirm'],
  ['avatar', 'profile', 'update'],
  ['avatar', 'biz', 'activate'],
  ['avatar', 'biz', 'close'],
  ['avatar', 'biz', 'runtime', 'update'],
  ['avatar', 'voice', 'create'],
  ['high-code-avatar', 'code', 'upload'],
  ['high-code-avatar', 'publish', 'start'],
]

const CliErrorBodySchema = z.object({
  code: z.string().min(1),
  message: z.string(),
  retryable: z.boolean().optional(),
  details: z.unknown().optional(),
})

const CliEnvelopeSchema = z.object({
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: CliErrorBodySchema.optional(),
  meta: z
    .object({
      schema_version: z.string().optional(),
    })
    .passthrough()
    .optional(),
})

const StatusDataSchema = z
  .object({
    credential_status: z.string().default('unknown'),
    logged_in: z.boolean().default(false),
    open_id: z.string().optional(),
    expires_at: z.string().optional(),
    token_expired: z.boolean().default(false),
    credentials_missing: z.boolean().default(false),
    token_missing: z.boolean().default(false),
    scope_insufficient: z.boolean().default(false),
    missing_scopes: z.array(z.string()).default([]),
    scope_metadata_missing: z.boolean().default(false),
    reauthorization_required: z.boolean().default(false),
    reauthorization_reason: z.string().optional(),
    required_scopes: z.array(z.string()).default([]),
    requested_scopes: z.array(z.string()).default([]),
    scope_verification: z.string().optional(),
  })
  .passthrough()

const LoginDataSchema = z
  .object({
    status: z.string().optional(),
    logged_in: z.boolean().default(false),
    open_id: z.string().optional(),
    expires_at: z.string().optional(),
    interval_seconds: z.number().positive().optional(),
    retry_after_seconds: z.number().nonnegative().optional(),
    qr_image_path: z.string().optional(),
    verification_url: z.string().optional(),
  })
  .passthrough()

const UpdateCheckDataSchema = z
  .object({
    current_version: z.string(),
    latest_version: z.string().optional(),
    update_available: z.boolean().default(false),
    updated: z.boolean().default(false),
  })
  .passthrough()

/** Structured failure thrown by Douyin Open CLI guards and execution paths. */
export class DouyinCliError extends HarnessError {
  readonly details?: JsonValue

  constructor(message: string, code: DouyinErrorCode, options?: ErrorOptions & { details?: JsonValue }) {
    super(message, code, options)
    if (options?.details !== undefined) this.details = options.details
  }
}

/** Validated invocation plan produced by {@link prepareDouyinInvocation}. */
export interface PreparedDouyinInvocation {
  readonly argv: readonly string[]
  readonly isWrite: boolean
  readonly dryRun: boolean
  readonly dataPayload?: string
}

/** Input parameters accepted by {@link prepareDouyinInvocation}. */
export interface DouyinInvocationInput {
  readonly command: readonly string[]
  readonly args?: readonly string[]
  readonly data?: string | JsonValue
  readonly dryRun?: boolean
  readonly yes?: boolean
}

/** Result returned by {@link executeDouyinCli}. */
export interface DouyinCliExecResult {
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
  readonly envelope?: DouyinCliEnvelope
}

/**
 * Convert an arbitrary parsed value into a lossless {@link JsonValue} safe for tool schemas and replay.
 * @param value - parsed JSON value or plain runtime data.
 * @returns normalized JSON value (`undefined` properties stripped).
 */
export function toLosslessJson(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value)
  if (Array.isArray(value)) return value.map((item) => toLosslessJson(item))
  if (typeof value === 'object') {
    const record: { [key: string]: JsonValue } = {}
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue
      record[key] = toLosslessJson(entry)
    }
    return record
  }
  return String(value)
}

/** Parse structured JSON stdout produced by `douyin-open-cli --output json`. */
export function parseCliEnvelope(stdout: string): DouyinCliEnvelope {
  const trimmed = stdout.trim()
  if (!trimmed) {
    throw new DouyinCliError('Douyin Open CLI produced empty output when JSON was expected.', 'INVALID_OUTPUT')
  }

  let raw: unknown
  try {
    raw = JSON.parse(trimmed)
  } catch (_directParseFailed) {
    const lines = trimmed.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean)
    const lastLine = lines.at(-1)
    if (lastLine === undefined) {
      throw new DouyinCliError('Douyin Open CLI produced non-JSON output.', 'INVALID_OUTPUT')
    }
    try {
      raw = JSON.parse(lastLine)
    } catch (error) {
      throw new DouyinCliError('Failed to parse JSON output from Douyin Open CLI.', 'INVALID_OUTPUT', {
        cause: error,
      })
    }
  }

  const parsed = CliEnvelopeSchema.safeParse(raw)
  if (!parsed.success) {
    throw new DouyinCliError('Douyin Open CLI JSON response omitted required ok/meta fields.', 'INVALID_OUTPUT')
  }

  const schemaVersion = parsed.data.meta?.schema_version
  if (parsed.data.ok) {
    return {
      ok: true,
      data: parsed.data.data ?? {},
      ...(schemaVersion === undefined ? {} : { schemaVersion }),
    }
  }

  const err: DouyinCliJsonError = parsed.data.error
    ? {
        code: parsed.data.error.code,
        message: parsed.data.error.message,
        ...(parsed.data.error.retryable === undefined ? {} : { retryable: parsed.data.error.retryable }),
        ...(parsed.data.error.details === undefined ? {} : { details: parsed.data.error.details }),
      }
    : {
        code: 'EXECUTION_FAILED',
        message: 'Douyin Open CLI returned ok=false without an error payload.',
      }
  return {
    ok: false,
    error: err,
    ...(schemaVersion === undefined ? {} : { schemaVersion }),
  }
}

/** Validate `auth status` `data` object into a typed {@link DouyinCredentialStatus}. */
export function parseCredentialStatusData(rawData: unknown): DouyinCredentialStatus {
  const parsed = StatusDataSchema.parse(rawData)
  return {
    credentialStatus: parsed.credential_status,
    loggedIn: parsed.logged_in,
    ...(parsed.open_id === undefined ? {} : { openId: parsed.open_id }),
    ...(parsed.expires_at === undefined ? {} : { expiresAt: parsed.expires_at }),
    tokenExpired: parsed.token_expired,
    credentialsMissing: parsed.credentials_missing,
    tokenMissing: parsed.token_missing,
    scopeInsufficient: parsed.scope_insufficient,
    missingScopes: parsed.missing_scopes,
    scopeMetadataMissing: parsed.scope_metadata_missing,
    reauthorizationRequired: parsed.reauthorization_required,
    ...(parsed.reauthorization_reason === undefined
      ? {}
      : { reauthorizationReason: parsed.reauthorization_reason }),
    requiredScopes: parsed.required_scopes,
    requestedScopes: parsed.requested_scopes,
    ...(parsed.scope_verification === undefined ? {} : { scopeVerification: parsed.scope_verification }),
  }
}

/** Validate `auth login --begin|--complete` `data` object into a typed {@link DouyinLoginFlowData}. */
export function parseLoginFlowData(rawData: unknown): DouyinLoginFlowData {
  const parsed = LoginDataSchema.parse(rawData)
  return {
    ...(parsed.status === undefined ? {} : { status: parsed.status }),
    loggedIn: parsed.logged_in,
    ...(parsed.open_id === undefined ? {} : { openId: parsed.open_id }),
    ...(parsed.expires_at === undefined ? {} : { expiresAt: parsed.expires_at }),
    ...(parsed.interval_seconds === undefined ? {} : { intervalSeconds: parsed.interval_seconds }),
    ...(parsed.retry_after_seconds === undefined ? {} : { retryAfterSeconds: parsed.retry_after_seconds }),
    ...(parsed.qr_image_path === undefined ? {} : { qrImagePath: parsed.qr_image_path }),
    ...(parsed.verification_url === undefined ? {} : { verificationUrl: parsed.verification_url }),
  }
}

/** Validate `self update --check` `data` object into a typed {@link DouyinUpdateCheckData}. */
export function parseUpdateCheckData(rawData: unknown): DouyinUpdateCheckData {
  const parsed = UpdateCheckDataSchema.parse(rawData)
  return {
    currentVersion: parsed.current_version,
    ...(parsed.latest_version === undefined ? {} : { latestVersion: parsed.latest_version }),
    updateAvailable: parsed.update_available,
    updated: parsed.updated,
  }
}

/** Derive credential-free connector {@link DouyinAccount} state from parsed `auth status`. */
export function accountFromCredentialStatus(status: DouyinCredentialStatus): DouyinAccount {
  if (!status.loggedIn || status.credentialsMissing || status.tokenMissing) {
    return { kind: 'signed-out', status }
  }
  if (status.tokenExpired) {
    return { kind: 'attention', reason: 'expired', status }
  }
  if (status.scopeInsufficient || status.missingScopes.length > 0) {
    return { kind: 'attention', reason: 'missing-scopes', status }
  }
  if (status.reauthorizationRequired) {
    return { kind: 'attention', reason: 'reauthorize', status }
  }
  return {
    kind: 'connected',
    ...(status.openId === undefined ? {} : { openId: status.openId }),
    ...(status.expiresAt === undefined ? {} : { expiresAt: status.expiresAt }),
    status,
  }
}

/** Interpret raw CLI stdout/exit code from `auth status` into a {@link DouyinAccount}. */
export function accountFromStatusOutput(exitCode: number | null, stdout: string, stderr: string): DouyinAccount {
  try {
    const envelope = parseCliEnvelope(stdout)
    if (!envelope.ok) {
      if (envelope.error.code === 'AUTH_REQUIRED') {
        return { kind: 'signed-out' }
      }
      return { kind: 'unhealthy', message: envelope.error.message || envelope.error.code }
    }
    return accountFromCredentialStatus(parseCredentialStatusData(envelope.data))
  } catch (error) {
    const detail = stderr.trim() || (error instanceof Error ? error.message : String(error))
    const codeLabel = exitCode === null ? '' : ` (exit ${exitCode})`
    return { kind: 'unhealthy', message: `${detail}${codeLabel}` }
  }
}

function startsWithTokens(tokens: readonly string[], prefix: readonly string[]): boolean {
  if (tokens.length < prefix.length) return false
  return prefix.every((part, idx) => tokens[idx] === part)
}

function containsGroupChatValue(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('im_group_chat')
  if (Array.isArray(value)) return value.some((item) => containsGroupChatValue(item))
  if (value !== null && typeof value === 'object') {
    return Object.values(value).some((item) => containsGroupChatValue(item))
  }
  return false
}

/**
 * Determine whether `command` + `args` triggers a write mutation requiring `--yes` (unless `--dry-run`).
 * @param command - command tokens without flags.
 * @param args - CLI flags passed after `command`.
 * @returns true when external state could be modified.
 */
export function isWriteCommand(command: readonly string[], args: readonly string[]): boolean {
  if (WRITE_COMMAND_PREFIXES.some((prefix) => startsWithTokens(command, prefix))) {
    return true
  }
  if (startsWithTokens(command, ['self', 'update'])) {
    return !args.includes('--check')
  }
  return false
}

/**
 * Validate a structured `douyin_cli` invocation against security, non-blocking, and write-safety rules.
 * @param input - user/model tool arguments.
 * @returns validated argv list, write classification, and serialized `--data` JSON payload if provided.
 */
export function prepareDouyinInvocation(input: DouyinInvocationInput): PreparedDouyinInvocation {
  const command = input.command.map((token) => token.trim())
  if (command.length === 0 || command.some((token) => token === '' || /\s/u.test(token) || token.startsWith('-'))) {
    throw new DouyinCliError(
      'command must be a non-empty array of subcommand tokens without spaces or leading dashes (pass flags in args).',
      'INVALID_INPUT',
    )
  }

  const rawArgs = [...(input.args ?? [])]
  for (const arg of rawArgs) {
    if (arg === '--debug-unsafe' || arg.startsWith('--debug-unsafe=')) {
      throw new DouyinCliError(
        'The --debug-unsafe flag is blocked because it can expose credentials in output.',
        'UNSAFE_FLAG',
      )
    }
    if (arg === '--output' || arg.startsWith('--output=')) {
      throw new DouyinCliError(
        'Do not pass --output in args; douyin_cli enforces --output json automatically.',
        'INVALID_INPUT',
      )
    }
    if (arg === '--data' || arg.startsWith('--data=')) {
      throw new DouyinCliError(
        'Pass OpenAPI JSON payloads via the data parameter instead of --data in args.',
        'INVALID_INPUT',
      )
    }
  }

  if (startsWithTokens(command, ['auth', 'login'])) {
    const nonBlocking = rawArgs.includes('--begin') || rawArgs.includes('--complete')
    if (!nonBlocking) {
      throw new DouyinCliError(
        'Blocking "auth login" is forbidden in tools; use douyin_auth with action "begin" and "complete".',
        'INVALID_INPUT',
      )
    }
  }

  let dataPayload: string | undefined
  let parsedDataForCheck: unknown
  if (input.data !== undefined) {
    if (typeof input.data === 'string') {
      const trimmed = input.data.trim()
      if (!trimmed) {
        throw new DouyinCliError('data must not be an empty string.', 'INVALID_INPUT')
      }
      try {
        parsedDataForCheck = JSON.parse(trimmed)
      } catch (error) {
        throw new DouyinCliError('data string must be valid JSON.', 'INVALID_INPUT', { cause: error })
      }
      dataPayload = trimmed
    } else {
      dataPayload = JSON.stringify(input.data)
      parsedDataForCheck = input.data
    }
  }

  if (startsWithTokens(command, ['avatar', 'biz'])) {
    if (rawArgs.some((arg) => arg.includes('im_group_chat')) || containsGroupChatValue(parsedDataForCheck)) {
      throw new DouyinCliError(
        'The im_group_chat avatar biz mode is prohibited by Douyin CLI safety policy.',
        'UNSAFE_ACTION',
      )
    }
  }

  const dryRun = input.dryRun === true || rawArgs.includes('--dry-run')
  const yes = input.yes === true || rawArgs.includes('--yes')
  const isWrite = isWriteCommand(command, rawArgs)

  if (isWrite && !dryRun && !yes) {
    throw new DouyinCliError(
      `Command "${command.join(' ')}" modifies Douyin account or Open Platform state. Run with dryRun: true first or confirm the exact parameters with the user before setting yes: true.`,
      'CONFIRMATION_REQUIRED',
    )
  }

  const argv = [...command, ...rawArgs]
  if (dryRun && !rawArgs.includes('--dry-run')) argv.push('--dry-run')
  if (yes && !rawArgs.includes('--yes')) argv.push('--yes')

  const omitsOutputFlag =
    command[0] === 'help' ||
    command[0] === 'self' ||
    rawArgs.includes('-h') ||
    rawArgs.includes('--help') ||
    rawArgs.includes('-v') ||
    rawArgs.includes('--version')
  if (!omitsOutputFlag) {
    argv.push('--output', 'json')
  }

  return {
    argv,
    isWrite,
    dryRun,
    ...(dataPayload === undefined ? {} : { dataPayload }),
  }
}

/**
 * Execute `douyin-open-cli` boundedly through `ctx.subprocess` with explicit release env vars
 * and optional UTF-8 no-BOM `--data` temp file handling.
 */
export async function executeDouyinCli(options: {
  readonly subprocess: SubprocessRuntime
  readonly release: DouyinRelease
  readonly argv: readonly string[]
  readonly cwd?: string
  readonly dataPayload?: string
  readonly timeoutMs: number
  readonly signal?: AbortSignal
  readonly parseJson?: boolean
}): Promise<DouyinCliExecResult> {
  if (options.signal?.aborted) {
    throw options.signal.reason instanceof Error
      ? options.signal.reason
      : new DOMException('Aborted', 'AbortError')
  }

  const executable =
    (await options.release.findExistingExecutable(options.signal)) ??
    (await options.release.install(options.signal))

  let tempDir: string | undefined
  const finalArgv = [...options.argv]
  try {
    if (options.dataPayload !== undefined) {
      tempDir = await mkdtemp(join(tmpdir(), 'dsh-douyin-'))
      await chmod(tempDir, 0o700).catch((_winIgnored) => {})
      const payloadPath = join(tempDir, 'payload.json')
      // Explicitly write UTF-8 bytes without BOM so Windows and POSIX CLIs parse JSON identically.
      await writeFile(payloadPath, Buffer.from(options.dataPayload, 'utf8'), { mode: 0o600 })
      finalArgv.push('--data', `@${payloadPath}`)
    }

    const timeoutSignal = AbortSignal.timeout(options.timeoutMs)
    const combinedSignal =
      options.signal !== undefined ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal

    const handle = options.subprocess.spawn({
      argv: [executable, ...finalArgv],
      cwd: options.cwd ?? process.cwd(),
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: MAX_STDOUT_BYTES },
        stderr: { maxBytes: MAX_STDERR_BYTES },
      },
      graceMs: TERMINATE_GRACE_MS,
      signal: combinedSignal,
      env: {
        ...scrubbedParentEnv(),
        ...options.release.envForProcess(),
      },
    })

    const outcome = await handle.done

    if (options.signal?.aborted) {
      throw options.signal.reason instanceof Error
        ? options.signal.reason
        : new DOMException('Aborted', 'AbortError')
    }
    if (timeoutSignal.aborted) {
      throw new DouyinCliError(
        `Douyin Open CLI command timed out after ${options.timeoutMs} ms.`,
        'EXECUTION_FAILED',
      )
    }

    const stdoutRead = handle.collected.stdout?.readFrom(0)
    const stderrRead = handle.collected.stderr?.readFrom(0)
    const stdout = stdoutRead?.text ?? ''
    const stderr = stderrRead?.text ?? ''

    if (stdoutRead?.lossy) {
      throw new DouyinCliError(
        `Douyin Open CLI stdout exceeded ${MAX_STDOUT_BYTES} bytes and could not be parsed cleanly.`,
        'INVALID_OUTPUT',
      )
    }
    if (outcome.signal !== null) {
      throw new DouyinCliError(
        `Douyin Open CLI terminated unexpectedly via signal ${outcome.signal}.`,
        'EXECUTION_FAILED',
      )
    }

    let envelope: DouyinCliEnvelope | undefined
    if (options.parseJson !== false && stdout.trim() !== '') {
      envelope = parseCliEnvelope(stdout)
    }

    return {
      exitCode: outcome.exitCode,
      stdout,
      stderr,
      ...(envelope === undefined ? {} : { envelope }),
    }
  } finally {
    if (tempDir !== undefined) {
      await mkdir(tempDir, { recursive: true }).catch((_ignored) => {})
      await rm(tempDir, { recursive: true, force: true }).catch((_cleanupIgnored) => {})
    }
  }
}
