/**
 * Pinned release verification, installation, channel configuration, and skill bundle wiring
 * for Douyin Open CLI (`douyin-open-cli`).
 *
 * @module dsh-douyin-open-cli/release
 */
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess';
import { type DouyinChannel, type DouyinConfig, type DouyinInstallMode, type DouyinPlatformKey } from './types.ts';
/** Metadata for one platform archive in a pinned Douyin Open CLI release. */
export interface DouyinReleaseAsset {
    readonly filename: string;
    readonly bytes: number;
    readonly sha256: string;
    readonly kind: 'tar.gz' | 'zip';
}
/** Pinned release manifest matching upstream `SHA256SUMS-1.0.1` and install scripts. */
export declare const DOUYIN_RELEASE: {
    readonly version: "1.0.1";
    readonly baseUrl: "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli";
    readonly versionCheckUrl: "https://open.douyin.com/api/douyin/v1/cli/version/";
    readonly maxArchiveBytes: number;
    readonly assets: {
        'darwin-x64': {
            filename: string;
            bytes: number;
            sha256: string;
            kind: "tar.gz";
        };
        'darwin-arm64': {
            filename: string;
            bytes: number;
            sha256: string;
            kind: "tar.gz";
        };
        'linux-x64': {
            filename: string;
            bytes: number;
            sha256: string;
            kind: "tar.gz";
        };
        'linux-arm64': {
            filename: string;
            bytes: number;
            sha256: string;
            kind: "tar.gz";
        };
        'win32-x64': {
            filename: string;
            bytes: number;
            sha256: string;
            kind: "zip";
        };
        'win32-arm64': {
            filename: string;
            bytes: number;
            sha256: string;
            kind: "zip";
        };
    };
};
/** Options accepted by {@link DouyinRelease} (injectable seams for deterministic testing). */
export interface DouyinReleaseOptions {
    readonly config: DouyinConfig;
    readonly packageRoot?: string;
    readonly dshHome?: string;
    readonly profileName?: string;
    readonly cacheRoot?: string;
    readonly platform?: NodeJS.Platform;
    readonly arch?: string;
    readonly homeDir?: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly fetchImpl?: typeof fetch;
    readonly subprocess?: SubprocessRuntime;
    readonly baseUrl?: string;
}
/** Snapshot of installation and configuration paths exposed to status diagnostics. */
export interface DouyinInstallState {
    readonly installed: boolean;
    readonly source: 'system' | 'managed' | 'none';
    readonly installMode: DouyinInstallMode;
    readonly executable?: string;
    readonly managedExecutable: string;
    readonly skillRoot: string;
    readonly referencesAvailable: boolean;
    readonly configDir: string;
    readonly authDir?: string;
    readonly channel?: string;
    readonly pinnedVersion: string;
}
/** Return whether `value` is a supported Douyin channel string. */
export declare function isDouyinChannel(value: string): value is DouyinChannel;
/**
 * Resolve the platform/architecture key for Douyin Open CLI release artifacts.
 * @param platform - Node platform string.
 * @param arch - Node CPU architecture string.
 * @returns normalized platform key matching release artifacts.
 * @throws when the platform/arch combination has no official release build.
 */
export declare function platformKey(platform?: NodeJS.Platform, arch?: string): DouyinPlatformKey;
/** Return the platform-specific executable file name (`douyin-open-cli` or `douyin-open-cli.exe`). */
export declare function binaryFileName(platform?: NodeJS.Platform): string;
/**
 * Resolve the Douyin config directory according to override, env, and OS defaults.
 * @param configuredDir - explicit config directory from plugin settings.
 * @param platform - target OS platform.
 * @param env - process environment map.
 * @param home - user home fallback.
 * @returns resolved config directory path (points directly at the `douyin-open-cli` config folder).
 */
export declare function resolveDouyinConfigDir(configuredDir?: string, platform?: NodeJS.Platform, env?: Readonly<Record<string, string | undefined>>, home?: string): string;
/**
 * Resolve the Douyin auth storage directory override when configured.
 * @param configuredDir - explicit auth directory from plugin settings.
 * @param env - process environment map.
 * @returns expanded path when overridden, or `undefined` to let the CLI choose its native store.
 */
export declare function resolveDouyinAuthDir(configuredDir?: string, env?: Readonly<Record<string, string | undefined>>): string | undefined;
/**
 * Manages binary discovery, verified archive download/extraction, channel persistence,
 * cache pruning, and runtime skill reference wiring for Douyin Open CLI.
 */
export declare class DouyinRelease {
    readonly config: DouyinConfig;
    readonly platform: NodeJS.Platform;
    readonly platformId: DouyinPlatformKey;
    readonly executableName: string;
    readonly packageRoot: string;
    readonly cacheRoot: string;
    readonly managedRoot: string;
    readonly managedExecutable: string;
    readonly managedSkillReferencesDir: string;
    readonly skillRoot: string;
    readonly configDir: string;
    readonly authDir?: string;
    readonly baseUrl: string;
    private readonly home;
    private readonly env;
    private readonly fetchImpl;
    private readonly subprocess?;
    private resolvedSystemExecutable;
    private systemLookupAttempted;
    private inflightInstall;
    constructor(options: DouyinReleaseOptions);
    /** Current best executable path (system binary when detected, otherwise managed binary path). */
    get executable(): string;
    /** Whether the CLI binary and bundled entry skill are present on disk. */
    isReady(): Promise<boolean>;
    /**
     * Synchronous readiness check used by `ctx.cliAccounts` `prepare.ready()`.
     * Reflects already-discovered system executable or managed binary + skill artifacts on disk.
     */
    ready(): boolean;
    /**
     * Synchronously materialize the lightweight bundled entry `SKILL.md` into `<skillRoot>/douyin/SKILL.md`
     * so `SkillFilesystem` discovers the `douyin` skill immediately at plugin load without waiting for
     * asynchronous binary installation.
     */
    ensureSkillEntrySync(): void;
    /** Synchronously inspect non-secret channel file under `<configDir>/channel`. */
    readConfiguredOrSavedChannel(): Promise<string | undefined>;
    /** Persist `config.channel` into `<configDir>/channel` when configured cleanly. */
    syncChannel(): Promise<void>;
    /** Build explicit process environment variables for spawning `douyin-open-cli`. */
    envForProcess(): Record<string, string>;
    /**
     * Discover an existing system `douyin-open-cli` executable from `binDir`, PATH, or OS default install paths.
     * @param signal - optional abort signal for PATH lookup.
     * @returns canonical executable path when found, or `undefined`.
     */
    detectSystemCli(signal?: AbortSignal): Promise<string | undefined>;
    /** Locate any already-usable executable respecting `installMode`. */
    findExistingExecutable(signal?: AbortSignal): Promise<string | undefined>;
    /** Return whether upstream `references/*.md` are currently materialized on disk. */
    hasReferencesOnDisk(): Promise<boolean>;
    /**
     * Ensure the entry `SKILL.md`, channel config, and CLI binary + references are installed and verified.
     * Deduplicates concurrent calls and validates archive size + SHA-256 digest before extraction.
     * @param signal - cancellation signal.
     * @returns executable path ready for spawning.
     */
    install(signal?: AbortSignal): Promise<string>;
    /** Collect current installation & configuration state without downloading anything. */
    inspectState(signal?: AbortSignal): Promise<DouyinInstallState>;
    /** Materialize lightweight entry `SKILL.md` into `<skillRoot>/douyin/SKILL.md` and wire any available references. */
    assembleSkillBundle(): Promise<void>;
    private configuredSystemReferencesDir;
    private findReferencesSourceDir;
    private linkOrCopyDir;
    private runInstall;
    private downloadAndExtractManaged;
    private extractTarGz;
    private extractZip;
    private pruneOldVersions;
}
//# sourceMappingURL=release.d.ts.map