/**
 * Pinned release verification, installation, channel configuration, and skill bundle wiring
 * for Douyin Open CLI (`douyin-open-cli`).
 *
 * @module dsh-douyin-open-cli/release
 */

import { createHash } from 'node:crypto'
import {
  constants as fsConstants,
  copyFileSync,
  existsSync,
  mkdirSync,
} from 'node:fs'
import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, normalize, posix, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { dshCachePath, expandHomePath } from '@deepseek-ai/dsh-home-paths'
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import { unzipSync } from 'fflate'
import * as tar from 'tar'
import {
  DOUYIN_CHANNELS,
  DOUYIN_CLI_PROGRAM,
  type DouyinChannel,
  type DouyinConfig,
  type DouyinInstallMode,
  type DouyinPlatformKey,
} from './types.ts'

/** Metadata for one platform archive in a pinned Douyin Open CLI release. */
export interface DouyinReleaseAsset {
  readonly filename: string
  readonly bytes: number
  readonly sha256: string
  readonly kind: 'tar.gz' | 'zip'
}

/** Pinned release manifest matching upstream `SHA256SUMS-1.0.1` and install scripts. */
export const DOUYIN_RELEASE = {
  version: '1.0.1',
  baseUrl: 'https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli',
  versionCheckUrl: 'https://open.douyin.com/api/douyin/v1/cli/version/',
  maxArchiveBytes: 256 * 1024 * 1024,
  assets: {
    'darwin-x64': {
      filename: 'douyin-open-cli-1.0.1-darwin-amd64.tar.gz',
      bytes: 10_377_683,
      sha256: 'cc3a19c49e06440f21db124679cc23cccd074f082796458ec1355e966b237137',
      kind: 'tar.gz',
    },
    'darwin-arm64': {
      filename: 'douyin-open-cli-1.0.1-darwin-arm64.tar.gz',
      bytes: 9_813_185,
      sha256: 'c7822f4b2e087b51a154d3b4cebceaf5cce4fb1cceb85c0272a9d1f6b3a02d20',
      kind: 'tar.gz',
    },
    'linux-x64': {
      filename: 'douyin-open-cli-1.0.1-linux-amd64.tar.gz',
      bytes: 10_344_360,
      sha256: '61e64c19228843fb276bdd77f9aa4cbdd3b29aaceb4fb1b43c5f9b240f6068ad',
      kind: 'tar.gz',
    },
    'linux-arm64': {
      filename: 'douyin-open-cli-1.0.1-linux-arm64.tar.gz',
      bytes: 8_800_179,
      sha256: '6ef76204b86c1f16b8d919cf2d9dfe8e8b7c04c8a9a9b907c68ada0d87427001c',
      kind: 'tar.gz',
    },
    'win32-x64': {
      filename: 'douyin-open-cli-1.0.1-windows-amd64.zip',
      bytes: 10_312_941,
      sha256: 'a072f0a5b24631a1283ceef8245c6bd4207fb6f89133a6525da7128979d421b4',
      kind: 'zip',
    },
    'win32-arm64': {
      filename: 'douyin-open-cli-1.0.1-windows-arm64.zip',
      bytes: 8_802_870,
      sha256: 'f2d7b1773b959eceafe66214a608f8ef110be4ae6912b6d38068cab020f03eed',
      kind: 'zip',
    },
  } satisfies Record<DouyinPlatformKey, DouyinReleaseAsset>,
} as const

/** Options accepted by {@link DouyinRelease} (injectable seams for deterministic testing). */
export interface DouyinReleaseOptions {
  readonly config: DouyinConfig
  readonly packageRoot?: string
  readonly dshHome?: string
  readonly profileName?: string
  readonly cacheRoot?: string
  readonly platform?: NodeJS.Platform
  readonly arch?: string
  readonly homeDir?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly fetchImpl?: typeof fetch
  readonly subprocess?: SubprocessRuntime
  readonly baseUrl?: string
}

/** Snapshot of installation and configuration paths exposed to status diagnostics. */
export interface DouyinInstallState {
  readonly installed: boolean
  readonly source: 'system' | 'managed' | 'none'
  readonly installMode: DouyinInstallMode
  readonly executable?: string
  readonly managedExecutable: string
  readonly skillRoot: string
  readonly referencesAvailable: boolean
  readonly configDir: string
  readonly authDir?: string
  readonly channel?: string
  readonly pinnedVersion: string
}

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BUNDLED_SKILL_MD = join(PACKAGE_ROOT, 'skills', 'douyin', 'SKILL.md')
const UPSTREAM_SKILL_PREFIX = 'skills/douyin-open-cli/'
const CHANNEL_SET: ReadonlySet<string> = new Set(DOUYIN_CHANNELS)

/** Return whether `value` is a supported Douyin channel string. */
export function isDouyinChannel(value: string): value is DouyinChannel {
  return CHANNEL_SET.has(value)
}

/**
 * Resolve the platform/architecture key for Douyin Open CLI release artifacts.
 * @param platform - Node platform string.
 * @param arch - Node CPU architecture string.
 * @returns normalized platform key matching release artifacts.
 * @throws when the platform/arch combination has no official release build.
 */
export function platformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): DouyinPlatformKey {
  if ((platform === 'darwin' || platform === 'linux' || platform === 'win32') && (arch === 'x64' || arch === 'arm64')) {
    return `${platform}-${arch}`
  }
  throw new HarnessError(
    `Unsupported platform/architecture for Douyin Open CLI: ${platform}/${arch}`,
    'INSTALL_FAILED',
  )
}

/** Return the platform-specific executable file name (`douyin-open-cli` or `douyin-open-cli.exe`). */
export function binaryFileName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? `${DOUYIN_CLI_PROGRAM}.exe` : DOUYIN_CLI_PROGRAM
}

/**
 * Resolve the Douyin config directory according to override, env, and OS defaults.
 * @param configuredDir - explicit config directory from plugin settings.
 * @param platform - target OS platform.
 * @param env - process environment map.
 * @param home - user home fallback.
 * @returns resolved config directory path (points directly at the `douyin-open-cli` config folder).
 */
export function resolveDouyinConfigDir(
  configuredDir?: string,
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
): string {
  const override = configuredDir?.trim()
  if (override) return resolve(expandHomePath(override))
  const envDir = env['DOUYIN_OPEN_CLI_CONFIG_DIR']?.trim()
  if (envDir) return resolve(expandHomePath(envDir))
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', DOUYIN_CLI_PROGRAM)
  if (platform === 'win32') {
    const appData = env['APPDATA']?.trim() || join(home, 'AppData', 'Roaming')
    return join(appData, DOUYIN_CLI_PROGRAM)
  }
  const xdgConfig = env['XDG_CONFIG_HOME']?.trim() || join(home, '.config')
  return join(xdgConfig, DOUYIN_CLI_PROGRAM)
}

/**
 * Resolve the Douyin auth storage directory override when configured.
 * @param configuredDir - explicit auth directory from plugin settings.
 * @param env - process environment map.
 * @returns expanded path when overridden, or `undefined` to let the CLI choose its native store.
 */
export function resolveDouyinAuthDir(
  configuredDir?: string,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | undefined {
  const override = configuredDir?.trim()
  if (override) return resolve(expandHomePath(override))
  const envDir = env['DOUYIN_OPEN_CLI_AUTH_DIR']?.trim()
  if (envDir) return resolve(expandHomePath(envDir))
  return undefined
}

async function isExecutableFile(candidate: string, platform: NodeJS.Platform): Promise<boolean> {
  try {
    const info = await stat(candidate)
    if (!info.isFile()) return false
    const mode = platform === 'win32' ? fsConstants.F_OK | fsConstants.R_OK : fsConstants.R_OK | fsConstants.X_OK
    await access(candidate, mode)
    return true
  } catch (_missingOrUnexecutable) {
    return false
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target)
    return true
  } catch (_missing) {
    return false
  }
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory()
  } catch (_missing) {
    return false
  }
}

function validateArchiveEntryPath(rawPath: string, exeName: string): string {
  if (rawPath.includes('\0')) {
    throw new HarnessError(`Archive contains null byte in entry path: ${JSON.stringify(rawPath)}`, 'INSTALL_FAILED')
  }
  const slashed = rawPath.replace(/\\/gu, '/').replace(/^\.\//u, '')
  if (slashed === '' || slashed.startsWith('/') || /^[A-Za-z]:/u.test(slashed)) {
    throw new HarnessError(`Archive contains disallowed absolute entry path: ${rawPath}`, 'INSTALL_FAILED')
  }
  const normalized = posix.normalize(slashed)
  if (normalized === '..' || normalized.startsWith('../')) {
    throw new HarnessError(`Archive contains path traversal entry: ${rawPath}`, 'INSTALL_FAILED')
  }
  const isBinary = normalized === exeName
  const isSkillRootFile = normalized === `${UPSTREAM_SKILL_PREFIX}SKILL.md`
  const isSkillReference =
    normalized.startsWith(`${UPSTREAM_SKILL_PREFIX}references/`) &&
    normalized.endsWith('.md') &&
    !normalized.includes('/../')
  if (!isBinary && !isSkillRootFile && !isSkillReference) {
    throw new HarnessError(`Archive contains unexpected entry outside CLI payload: ${rawPath}`, 'INSTALL_FAILED')
  }
  return normalized
}

async function readBoundedResponse(
  response: Response,
  expectedBytes: number,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  if (!response.ok) {
    throw new HarnessError(
      `Failed to download Douyin Open CLI archive (HTTP ${response.status} ${response.statusText})`,
      'INSTALL_FAILED',
    )
  }
  const lengthHeader = response.headers.get('content-length')
  if (lengthHeader !== null) {
    const parsedLength = Number(lengthHeader)
    if (!Number.isFinite(parsedLength) || parsedLength <= 0 || parsedLength > maxBytes) {
      throw new HarnessError(
        `Unexpected archive Content-Length header: ${lengthHeader}`,
        'INSTALL_FAILED',
      )
    }
    if (expectedBytes > 0 && parsedLength !== expectedBytes) {
      throw new HarnessError(
        `Archive Content-Length ${parsedLength} does not match expected ${expectedBytes} bytes`,
        'HASH_MISMATCH',
      )
    }
  }
  if (response.body === null) {
    return Buffer.from(await response.arrayBuffer())
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError')
      }
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        throw new HarnessError(
          `Downloaded archive exceeded ${maxBytes} byte ceiling`,
          'INSTALL_FAILED',
        )
      }
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch((_ignored) => {})
  }
  return Buffer.concat(chunks, total)
}

/**
 * Manages binary discovery, verified archive download/extraction, channel persistence,
 * cache pruning, and runtime skill reference wiring for Douyin Open CLI.
 */
export class DouyinRelease {
  readonly config: DouyinConfig
  readonly platform: NodeJS.Platform
  readonly platformId: DouyinPlatformKey
  readonly executableName: string
  readonly packageRoot: string
  readonly cacheRoot: string
  readonly managedRoot: string
  readonly managedExecutable: string
  readonly managedSkillReferencesDir: string
  readonly skillRoot: string
  readonly configDir: string
  readonly authDir?: string
  readonly baseUrl: string

  private readonly home: string
  private readonly env: Readonly<Record<string, string | undefined>>
  private readonly fetchImpl: typeof fetch
  private readonly subprocess?: SubprocessRuntime
  private resolvedSystemExecutable: string | undefined
  private systemLookupAttempted = false
  private inflightInstall: Promise<string> | undefined

  constructor(options: DouyinReleaseOptions) {
    this.config = options.config
    this.platform = options.platform ?? process.platform
    this.platformId = platformKey(this.platform, options.arch ?? process.arch)
    this.executableName = binaryFileName(this.platform)
    this.packageRoot = options.packageRoot ?? PACKAGE_ROOT
    this.home = options.homeDir ?? homedir()
    this.env = options.env ?? process.env
    this.fetchImpl = options.fetchImpl ?? fetch
    if (options.subprocess !== undefined) this.subprocess = options.subprocess
    this.baseUrl = (options.baseUrl ?? DOUYIN_RELEASE.baseUrl).replace(/\/+$/u, '')

    const dshHome = options.dshHome
    const profileSegment = options.profileName?.trim() || 'default'
    this.cacheRoot =
      options.cacheRoot ??
      (dshHome ? dshCachePath({ dshHome }, 'douyin', profileSegment) : dshCachePath('douyin', profileSegment))

    this.managedRoot = join(this.cacheRoot, 'releases', DOUYIN_RELEASE.version, this.platformId)
    const explicitBinDir = options.config.binDir?.trim()
    this.managedExecutable =
      options.config.installMode === 'managed' && explicitBinDir
        ? join(resolve(expandHomePath(explicitBinDir)), this.executableName)
        : join(this.managedRoot, this.executableName)
    this.managedSkillReferencesDir = join(this.managedRoot, UPSTREAM_SKILL_PREFIX, 'references')
    this.skillRoot = join(this.cacheRoot, 'skills')
    this.configDir = resolveDouyinConfigDir(options.config.configDir, this.platform, this.env, this.home)
    const authDir = resolveDouyinAuthDir(options.config.authDir, this.env)
    if (authDir !== undefined) this.authDir = authDir
  }

  /** Current best executable path (system binary when detected, otherwise managed binary path). */
  get executable(): string {
    if (this.config.installMode === 'managed') return this.managedExecutable
    return this.resolvedSystemExecutable ?? this.managedExecutable
  }

  /** Whether the CLI binary and bundled entry skill are present on disk. */
  async isReady(): Promise<boolean> {
    const exe = await this.findExistingExecutable()
    if (exe === undefined) return false
    if (!(await pathExists(join(this.skillRoot, 'douyin', 'SKILL.md')))) return false
    if (this.config.installMode === 'system') return true
    return await this.hasReferencesOnDisk()
  }

  /**
   * Synchronous readiness check used by `ctx.cliAccounts` `prepare.ready()`.
   * Reflects already-discovered system executable or managed binary + skill artifacts on disk.
   */
  ready(): boolean {
    const skillReady = existsSync(join(this.skillRoot, 'douyin', 'SKILL.md'))
    if (!skillReady) return false
    if (this.config.installMode === 'system') {
      return this.resolvedSystemExecutable !== undefined && existsSync(this.resolvedSystemExecutable)
    }
    const hasBinary =
      (this.config.installMode === 'auto' &&
        this.resolvedSystemExecutable !== undefined &&
        existsSync(this.resolvedSystemExecutable)) ||
      existsSync(this.managedExecutable)
    if (!hasBinary) return false
    return (
      existsSync(this.managedSkillReferencesDir) ||
      existsSync(this.configuredSystemReferencesDir()) ||
      existsSync(join(this.home, '.agents', 'skills', DOUYIN_CLI_PROGRAM, 'references'))
    )
  }

  /**
   * Synchronously materialize the lightweight bundled entry `SKILL.md` into `<skillRoot>/douyin/SKILL.md`
   * so `SkillFilesystem` discovers the `douyin` skill immediately at plugin load without waiting for
   * asynchronous binary installation.
   */
  ensureSkillEntrySync(): void {
    const douyinSkillDir = join(this.skillRoot, 'douyin')
    mkdirSync(douyinSkillDir, { recursive: true })
    const sourceSkillMd = join(this.packageRoot, 'skills', 'douyin', 'SKILL.md')
    const skillSource = existsSync(sourceSkillMd) ? sourceSkillMd : BUNDLED_SKILL_MD
    copyFileSync(skillSource, join(douyinSkillDir, 'SKILL.md'))
  }

  /** Synchronously inspect non-secret channel file under `<configDir>/channel`. */
  async readConfiguredOrSavedChannel(): Promise<string | undefined> {
    if (this.config.channel !== undefined) return this.config.channel
    try {
      const content = (await readFile(join(this.configDir, 'channel'), 'utf8')).trim().toLowerCase()
      return isDouyinChannel(content) ? content : undefined
    } catch (_missing) {
      return undefined
    }
  }

  /** Persist `config.channel` into `<configDir>/channel` when configured cleanly. */
  async syncChannel(): Promise<void> {
    if (this.config.channel === undefined) return
    if (!isDouyinChannel(this.config.channel)) {
      throw new HarnessError(`Unsupported Douyin channel: ${this.config.channel}`, 'CHANNEL_INVALID')
    }
    await mkdir(this.configDir, { recursive: true })
    const target = join(this.configDir, 'channel')
    const tmp = `${target}.tmp-${process.pid}`
    await writeFile(tmp, `${this.config.channel}\n`, { mode: 0o600 })
    await rename(tmp, target)
  }

  /** Build explicit process environment variables for spawning `douyin-open-cli`. */
  envForProcess(): Record<string, string> {
    const out: Record<string, string> = {
      DOUYIN_OPEN_CLI_CONFIG_DIR: this.configDir,
      DOUYIN_OPEN_CLI_SKILLS_DIR: this.skillRoot,
    }
    if (this.config.channel !== undefined) out['DOUYIN_OPEN_CLI_CHANNEL'] = this.config.channel
    if (this.authDir !== undefined) out['DOUYIN_OPEN_CLI_AUTH_DIR'] = this.authDir
    return out
  }

  /**
   * Discover an existing system `douyin-open-cli` executable from `binDir`, PATH, or OS default install paths.
   * @param signal - optional abort signal for PATH lookup.
   * @returns canonical executable path when found, or `undefined`.
   */
  async detectSystemCli(signal?: AbortSignal): Promise<string | undefined> {
    const candidates: string[] = []
    const binDir = this.config.binDir?.trim()
    if (binDir) {
      candidates.push(join(resolve(expandHomePath(binDir)), this.executableName))
    }
    if (this.subprocess !== undefined) {
      try {
        const resolved = await this.subprocess.resolveExecutable(DOUYIN_CLI_PROGRAM, undefined, signal)
        candidates.push(resolved)
      } catch (_notOnPath) {
        // Not present on PATH; continue checking well-known user bin locations.
      }
    } else if (typeof this.env['PATH'] === 'string') {
      const separator = this.platform === 'win32' ? ';' : ':'
      for (const dir of this.env['PATH'].split(separator)) {
        if (dir.trim()) candidates.push(join(dir.trim(), this.executableName))
      }
    }

    if (this.platform === 'win32') {
      const localAppData = this.env['LOCALAPPDATA']?.trim() || join(this.home, 'AppData', 'Local')
      candidates.push(join(localAppData, DOUYIN_CLI_PROGRAM, this.executableName))
      candidates.push(join(this.home, '.local', 'bin', this.executableName))
    } else {
      candidates.push(join(this.home, '.local', 'bin', this.executableName))
    }

    const seen = new Set<string>()
    for (const candidate of candidates) {
      const normalized = normalize(candidate)
      if (seen.has(normalized)) continue
      seen.add(normalized)
      if (await isExecutableFile(normalized, this.platform)) {
        this.resolvedSystemExecutable = normalized
        this.systemLookupAttempted = true
        return normalized
      }
    }
    this.resolvedSystemExecutable = undefined
    this.systemLookupAttempted = true
    return undefined
  }

  /** Locate any already-usable executable respecting `installMode`. */
  async findExistingExecutable(signal?: AbortSignal): Promise<string | undefined> {
    if (this.config.installMode !== 'managed') {
      const sys =
        this.systemLookupAttempted && this.resolvedSystemExecutable !== undefined
          ? (await isExecutableFile(this.resolvedSystemExecutable, this.platform)
              ? this.resolvedSystemExecutable
              : undefined)
          : await this.detectSystemCli(signal)
      if (sys !== undefined) return sys
      if (this.config.installMode === 'system') return undefined
    }
    if (await isExecutableFile(this.managedExecutable, this.platform)) {
      return this.managedExecutable
    }
    return undefined
  }

  /** Return whether upstream `references/*.md` are currently materialized on disk. */
  async hasReferencesOnDisk(): Promise<boolean> {
    return (
      (await isDirectory(this.managedSkillReferencesDir)) ||
      (await isDirectory(this.configuredSystemReferencesDir()))
    )
  }

  /**
   * Ensure the entry `SKILL.md`, channel config, and CLI binary + references are installed and verified.
   * Deduplicates concurrent calls and validates archive size + SHA-256 digest before extraction.
   * @param signal - cancellation signal.
   * @returns executable path ready for spawning.
   */
  async install(signal?: AbortSignal): Promise<string> {
    if (this.inflightInstall !== undefined) {
      return await this.inflightInstall
    }
    const task = this.runInstall(signal).finally(() => {
      this.inflightInstall = undefined
    })
    this.inflightInstall = task
    return await task
  }

  /** Collect current installation & configuration state without downloading anything. */
  async inspectState(signal?: AbortSignal): Promise<DouyinInstallState> {
    let executable: string | undefined
    let source: 'system' | 'managed' | 'none' = 'none'

    if (this.config.installMode !== 'managed') {
      const sys = await this.detectSystemCli(signal)
      if (sys !== undefined) {
        executable = sys
        source = 'system'
      }
    }
    if (executable === undefined && this.config.installMode !== 'system') {
      if (await isExecutableFile(this.managedExecutable, this.platform)) {
        executable = this.managedExecutable
        source = 'managed'
      }
    }

    const channel = await this.readConfiguredOrSavedChannel()
    const referencesAvailable = await this.hasReferencesOnDisk()

    return {
      installed: executable !== undefined,
      source,
      installMode: this.config.installMode,
      ...(executable === undefined ? {} : { executable }),
      managedExecutable: this.managedExecutable,
      skillRoot: this.skillRoot,
      referencesAvailable,
      configDir: this.configDir,
      ...(this.authDir === undefined ? {} : { authDir: this.authDir }),
      ...(channel === undefined ? {} : { channel }),
      pinnedVersion: DOUYIN_RELEASE.version,
    }
  }

  /** Materialize lightweight entry `SKILL.md` into `<skillRoot>/douyin/SKILL.md` and wire any available references. */
  async assembleSkillBundle(): Promise<void> {
    const douyinSkillDir = join(this.skillRoot, 'douyin')
    await mkdir(douyinSkillDir, { recursive: true })
    const sourceSkillMd = join(this.packageRoot, 'skills', 'douyin', 'SKILL.md')
    const skillSource = (await pathExists(sourceSkillMd)) ? sourceSkillMd : BUNDLED_SKILL_MD
    await cp(skillSource, join(douyinSkillDir, 'SKILL.md'))

    const referencesTarget = await this.findReferencesSourceDir()
    const skillRefsLink = join(douyinSkillDir, 'references')
    if (referencesTarget !== undefined) {
      await this.linkOrCopyDir(referencesTarget, skillRefsLink)
    }

    const extraSkillsDir = this.config.skillsDir?.trim()
    if (extraSkillsDir) {
      const resolvedExtra = resolve(expandHomePath(extraSkillsDir), 'douyin')
      if (normalize(resolvedExtra) !== normalize(douyinSkillDir)) {
        await mkdir(resolvedExtra, { recursive: true })
        await cp(skillSource, join(resolvedExtra, 'SKILL.md'))
        if (referencesTarget !== undefined) {
          await this.linkOrCopyDir(referencesTarget, join(resolvedExtra, 'references'))
        }
      }
    }
  }

  private configuredSystemReferencesDir(): string {
    const base = this.config.skillsDir?.trim()
      ? resolve(expandHomePath(this.config.skillsDir.trim()))
      : join(this.home, '.agents', 'skills')
    return join(base, DOUYIN_CLI_PROGRAM, 'references')
  }

  private async findReferencesSourceDir(): Promise<string | undefined> {
    if (await isDirectory(this.managedSkillReferencesDir)) return this.managedSkillReferencesDir
    const systemRefs = this.configuredSystemReferencesDir()
    if (await isDirectory(systemRefs)) return systemRefs
    const fallbackRefs = join(this.home, '.agents', 'skills', DOUYIN_CLI_PROGRAM, 'references')
    if (await isDirectory(fallbackRefs)) return fallbackRefs
    return undefined
  }

  private async linkOrCopyDir(target: string, dest: string): Promise<void> {
    const resolvedTarget = resolve(target)
    try {
      const existing = await lstat(dest)
      if (existing.isSymbolicLink()) {
        const current = await readlink(dest)
        if (resolve(dirname(dest), current) === resolvedTarget) return
      }
      await rm(dest, { recursive: true, force: true })
    } catch (_missing) {
      // Destination does not exist yet.
    }

    try {
      const type = this.platform === 'win32' ? 'junction' : 'dir'
      await symlink(resolvedTarget, dest, type)
    } catch (_symlinkDenied) {
      await cp(resolvedTarget, dest, { recursive: true })
    }
  }

  private async runInstall(signal?: AbortSignal): Promise<string> {
    await this.syncChannel()

    let systemExe: string | undefined
    if (this.config.installMode !== 'managed') {
      systemExe = await this.detectSystemCli(signal)
      if (this.config.installMode === 'system') {
        if (systemExe === undefined) {
          throw new HarnessError(
            'Douyin Open CLI executable not found on PATH or binDir while installMode is "system". Install douyin-open-cli or switch installMode to "auto".',
            'CLI_NOT_INSTALLED',
          )
        }
        await this.assembleSkillBundle()
        return systemExe
      }
    }

    const managedReady = await isExecutableFile(this.managedExecutable, this.platform)
    const refsReady = await this.hasReferencesOnDisk()

    // In 'auto' mode we download the verified archive once if either the CLI binary (when absent on system)
    // or the upstream skill references are missing on disk.
    if ((!managedReady && systemExe === undefined) || !refsReady) {
      await this.downloadAndExtractManaged(signal)
      await this.pruneOldVersions()
    }

    await this.assembleSkillBundle()
    return systemExe ?? this.managedExecutable
  }

  private async downloadAndExtractManaged(signal?: AbortSignal): Promise<void> {
    const asset = DOUYIN_RELEASE.assets[this.platformId]
    const url = `${this.baseUrl}/${asset.filename}`
    const response = await this.fetchImpl(url, { ...(signal === undefined ? {} : { signal }) })
    const archiveBytes = await readBoundedResponse(response, asset.bytes, DOUYIN_RELEASE.maxArchiveBytes, signal)

    const digest = createHash('sha256').update(archiveBytes).digest('hex')
    if (digest !== asset.sha256) {
      throw new HarnessError(
        `SHA-256 verification failed for ${asset.filename}: expected ${asset.sha256}, got ${digest}`,
        'HASH_MISMATCH',
      )
    }

    const parent = dirname(this.managedRoot)
    await mkdir(parent, { recursive: true })
    const stagingDir = `${this.managedRoot}.staging-${process.pid}-${Date.now()}`
    await mkdir(stagingDir, { recursive: true })

    try {
      if (asset.kind === 'tar.gz') {
        await this.extractTarGz(archiveBytes, stagingDir)
      } else {
        await this.extractZip(archiveBytes, stagingDir)
      }

      const stagedExe = join(stagingDir, this.executableName)
      if (!(await pathExists(stagedExe))) {
        throw new HarnessError(
          `Verified archive ${asset.filename} did not contain ${this.executableName}`,
          'INSTALL_FAILED',
        )
      }
      if (this.platform !== 'win32') {
        await chmod(stagedExe, 0o755)
      }

      // Replace managedRoot cleanly, copying binary out if user configured custom binDir in managed mode.
      await rm(this.managedRoot, { recursive: true, force: true })
      await rename(stagingDir, this.managedRoot)

      if (this.config.installMode === 'managed' && this.config.binDir?.trim()) {
        const destDir = dirname(this.managedExecutable)
        await mkdir(destDir, { recursive: true })
        const tmpBin = `${this.managedExecutable}.tmp-${process.pid}`
        await cp(join(this.managedRoot, this.executableName), tmpBin)
        if (this.platform !== 'win32') await chmod(tmpBin, 0o755)
        await rename(tmpBin, this.managedExecutable)
      }
    } catch (error) {
      await rm(stagingDir, { recursive: true, force: true }).catch((_cleanupIgnored) => {})
      throw error
    }
  }

  private async extractTarGz(archiveBytes: Buffer, targetDir: string): Promise<void> {
    const archivePath = join(targetDir, '__archive.tar.gz')
    await writeFile(archivePath, archiveBytes)
    try {
      await tar.t({
        file: archivePath,
        onReadEntry: (entry) => {
          if (entry.type === 'Directory') return
          if (entry.type !== 'File') {
            throw new HarnessError(`Disallowed non-regular archive entry ${entry.path} (${entry.type})`, 'INSTALL_FAILED')
          }
          validateArchiveEntryPath(entry.path, this.executableName)
        },
      })

      await tar.x({
        file: archivePath,
        cwd: targetDir,
        preservePaths: false,
        strict: true,
        filter: (entryPath) => {
          const cleaned = entryPath.replace(/\\/gu, '/').replace(/^\.\//u, '').replace(/\/$/u, '')
          return (
            cleaned === this.executableName ||
            cleaned === 'skills' ||
            cleaned === 'skills/douyin-open-cli' ||
            cleaned === `${UPSTREAM_SKILL_PREFIX}SKILL.md` ||
            cleaned === `${UPSTREAM_SKILL_PREFIX}references` ||
            cleaned.startsWith(`${UPSTREAM_SKILL_PREFIX}references/`)
          )
        },
      })
    } finally {
      await rm(archivePath, { force: true }).catch((_cleanupIgnored) => {})
    }
  }

  private async extractZip(archiveBytes: Buffer, targetDir: string): Promise<void> {
    const files = unzipSync(archiveBytes)
    let totalBytes = 0
    for (const [rawEntryName, content] of Object.entries(files)) {
      if (rawEntryName.endsWith('/')) continue
      const safeRelPath = validateArchiveEntryPath(rawEntryName, this.executableName)
      totalBytes += content.byteLength
      if (totalBytes > DOUYIN_RELEASE.maxArchiveBytes) {
        throw new HarnessError('Uncompressed archive payload exceeds safety ceiling', 'INSTALL_FAILED')
      }
      const destPath = join(targetDir, ...safeRelPath.split('/'))
      await mkdir(dirname(destPath), { recursive: true })
      await writeFile(destPath, content)
    }
  }

  private async pruneOldVersions(): Promise<void> {
    const releasesDir = join(this.cacheRoot, 'releases')
    try {
      const entries = await readdir(releasesDir)
      for (const entry of entries) {
        if (entry === DOUYIN_RELEASE.version) continue
        await rm(join(releasesDir, entry), { recursive: true, force: true })
      }
    } catch (_missingReleases) {
      // Ignore absence when cleaning stale versions.
    }
  }
}
