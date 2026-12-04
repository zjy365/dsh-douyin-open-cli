/**
 * Shared constants, configuration interfaces, CLI envelope types, and
 * credential-free account state definitions for the Douyin Open CLI plugin.
 *
 * @module dsh-douyin-open-cli/types
 */
/** Published npm package name for this plugin. */
export declare const DOUYIN_PLUGIN_NAME = "dsh-douyin-open-cli";
/** Short Cordis plugin name and runtime-context stem (`douyin:cli`). */
export declare const DOUYIN_SHORT_NAME = "douyin";
/** Human-readable product name shown in UI and runtime context. */
export declare const DOUYIN_CLI_PRODUCT = "Douyin Open CLI";
/** Native binary program name without platform extension. */
export declare const DOUYIN_CLI_PROGRAM = "douyin-open-cli";
/** Expected hosts permitted for interactive Douyin QR/OAuth pages. */
export declare const DOUYIN_AUTH_HOSTS: readonly ["api.amemv.com", "open.douyin.com", "douyin.com"];
/** Distribution channels supported by Douyin Open CLI 1.0.x. */
export declare const DOUYIN_CHANNELS: readonly ["aihsx", "kaka", "zhendi", "kpznx", "syhcb"];
/** Valid distribution channel identifier. */
export type DouyinChannel = (typeof DOUYIN_CHANNELS)[number];
/** Installation discovery strategy for the CLI binary. */
export declare const DOUYIN_INSTALL_MODES: readonly ["auto", "managed", "system"];
/** Installation strategy: `'auto'` (prefer system, install managed if missing), `'managed'`, or `'system'`. */
export type DouyinInstallMode = (typeof DOUYIN_INSTALL_MODES)[number];
/** Supported Plugins page account operations for Douyin Open CLI. */
export type DouyinOperationKind = 'check' | 'sign-in' | 'reauthorize' | 'sign-out';
/** Active operation phases reported to `ctx.cliAccounts`. */
export type DouyinAccountPhase = 'preparing' | 'authorizing' | 'reauthorizing';
/** Command identifiers exposed by operation failures in `ctx.cliAccounts`. */
export type DouyinCommandId = 'status' | 'login-begin' | 'login-complete' | 'logout';
/** Dictionary key set shared between UI dictionaries and account presenters. */
export type DouyinDictionaryKey = 'section.title' | 'section.hint' | 'section.activationTitle' | 'section.activationBody' | 'badge.connected' | 'badge.attention' | 'badge.unavailable' | 'note.expiresAt' | 'op.check.label' | 'op.check.success' | 'op.signIn.label' | 'op.signIn.success' | 'op.reauthorize.label' | 'op.reauthorize.success' | 'op.signOut.label' | 'op.signOut.confirmTitle' | 'op.signOut.confirmBody' | 'op.signOut.confirmLabel' | 'op.signOut.success' | 'state.checking' | 'state.cancelling' | 'state.preparing' | 'state.authorizing' | 'state.reauthorizing' | 'state.notInstalled' | 'state.signedOut' | 'state.connected' | 'state.connectedWithOpenId' | 'state.expired' | 'state.missingScopes' | 'state.reauthorize' | 'state.unhealthy' | 'state.openLinkHint' | 'action.cancel' | 'action.open' | 'action.retry' | 'action.refresh';
/** Platform/architecture tuple identifiers matching upstream Douyin CLI releases. */
export type DouyinPlatformKey = 'darwin-x64' | 'darwin-arm64' | 'linux-x64' | 'linux-arm64' | 'win32-x64' | 'win32-arm64';
/** Validated plugin configuration parsed by Cordis / Schemastery. */
export interface DouyinConfig {
    /** Installation mode for `douyin-open-cli` binary resolution. */
    installMode: DouyinInstallMode;
    /** Optional channel code persisted into `<configDir>/channel`. */
    channel?: DouyinChannel | undefined;
    /** Optional directory holding a user-installed or managed binary. */
    binDir?: string | undefined;
    /** Optional directory where Douyin skill references live or should be linked. */
    skillsDir?: string | undefined;
    /** Optional override for `DOUYIN_OPEN_CLI_CONFIG_DIR`. */
    configDir?: string | undefined;
    /** Optional override for `DOUYIN_OPEN_CLI_AUTH_DIR`. */
    authDir?: string | undefined;
    /** Deadline in seconds when waiting for QR authorization completion. */
    loginTimeoutSeconds: number;
    /** Default execution timeout in milliseconds for model-triggered CLI calls. */
    toolTimeoutMs: number;
}
/** Parsed credential-free authorization status returned by `douyin-open-cli auth status --output json`. */
export interface DouyinCredentialStatus {
    readonly credentialStatus: string;
    readonly loggedIn: boolean;
    readonly openId?: string;
    readonly expiresAt?: string;
    readonly tokenExpired: boolean;
    readonly credentialsMissing: boolean;
    readonly tokenMissing: boolean;
    readonly scopeInsufficient: boolean;
    readonly missingScopes: readonly string[];
    readonly scopeMetadataMissing: boolean;
    readonly reauthorizationRequired: boolean;
    readonly reauthorizationReason?: string;
    readonly requiredScopes: readonly string[];
    readonly requestedScopes: readonly string[];
    readonly scopeVerification?: string;
}
/** Parsed payload returned by `douyin-open-cli auth login --begin|--complete --output json`. */
export interface DouyinLoginFlowData {
    readonly status?: string;
    readonly loggedIn: boolean;
    readonly openId?: string;
    readonly expiresAt?: string;
    readonly intervalSeconds?: number;
    readonly retryAfterSeconds?: number;
    readonly qrImagePath?: string;
    readonly verificationUrl?: string;
}
/** Parsed payload returned by `douyin-open-cli self update --check --output json`. */
export interface DouyinUpdateCheckData {
    readonly currentVersion: string;
    readonly latestVersion?: string;
    readonly updateAvailable: boolean;
    readonly updated: boolean;
}
/** Credential-free Douyin connector account snapshot for UI and state checks. */
export type DouyinAccount = {
    readonly kind: 'not-installed';
} | {
    readonly kind: 'signed-out';
    readonly status?: DouyinCredentialStatus;
} | {
    readonly kind: 'connected';
    readonly openId?: string;
    readonly expiresAt?: string;
    readonly status: DouyinCredentialStatus;
} | {
    readonly kind: 'attention';
    readonly reason: 'expired' | 'missing-scopes' | 'reauthorize';
    readonly status: DouyinCredentialStatus;
} | {
    readonly kind: 'unhealthy';
    readonly message: string;
};
/** Structured error payload emitted by `douyin-open-cli` when `ok: false`. */
export interface DouyinCliJsonError {
    readonly code: string;
    readonly message: string;
    readonly retryable?: boolean;
    readonly details?: unknown;
}
/** Normalized JSON envelope parsed from Douyin CLI stdout. */
export type DouyinCliEnvelope<T = unknown> = {
    readonly ok: true;
    readonly data: T;
    readonly schemaVersion?: string;
} | {
    readonly ok: false;
    readonly error: DouyinCliJsonError;
    readonly schemaVersion?: string;
};
/** Machine-routable error codes thrown by `DouyinCliError`. */
export type DouyinErrorCode = 'CLI_NOT_INSTALLED' | 'AUTH_REQUIRED' | 'AUTH_TIMEOUT' | 'INVALID_INPUT' | 'UNSAFE_FLAG' | 'UNSAFE_ACTION' | 'CONFIRMATION_REQUIRED' | 'EXECUTION_FAILED' | 'INVALID_OUTPUT' | 'CHANNEL_INVALID' | 'INSTALL_FAILED' | 'HASH_MISMATCH';
//# sourceMappingURL=types.d.ts.map