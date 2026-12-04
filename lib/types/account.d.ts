/**
 * Douyin Open CLI Plugins page account registration (`ctx.cliAccounts`) and QR login polling.
 *
 * @module dsh-douyin-open-cli/account
 */
import type { CliAccountRegistration } from '@deepseek-ai/dsh-cli-account/types';
import { type SubprocessRuntime } from '@deepseek-ai/dsh-subprocess';
import { type DouyinRelease } from './release.ts';
import { type DouyinAccount, type DouyinAccountPhase, type DouyinCommandId, type DouyinDictionaryKey, type DouyinOperationKind } from './types.ts';
/** Validate that a QR authorization URL is HTTPS and hosted on one of Douyin's allowed domains. */
export declare function isAllowedAuthorizationUrl(rawUrl: string): boolean;
/** Sleep until `ms` elapses or `signal` aborts, rejecting with the abort reason on cancellation. */
export declare function sleepWithSignal(ms: number, signal: AbortSignal): Promise<void>;
/** Options accepted by {@link createDouyinAccountRegistration}. */
export interface DouyinAccountRegistrationOptions {
    readonly release: DouyinRelease;
    readonly subprocess: SubprocessRuntime;
    readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}
/** Build the complete `CliAccountRegistration` for `ctx.cliAccounts.register(...)`. */
export declare function createDouyinAccountRegistration(options: DouyinAccountRegistrationOptions): CliAccountRegistration<DouyinAccount, DouyinOperationKind, DouyinAccountPhase, DouyinCommandId, DouyinDictionaryKey>;
//# sourceMappingURL=account.d.ts.map