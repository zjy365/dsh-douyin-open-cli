/**
 * Model-facing tools (`douyin_status`, `douyin_auth`, `douyin_cli`) registered with `ctx.tools`.
 *
 * @module dsh-douyin-open-cli/tools
 */
import type { CliAccountHandle } from '@deepseek-ai/dsh-cli-account/types';
import type { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess';
import { type ToolDefinition } from '@deepseek-ai/dsh-tools';
import type { DouyinRelease } from './release.ts';
import type { DouyinAccount, DouyinAccountPhase, DouyinCommandId, DouyinOperationKind } from './types.ts';
/** Shared mutable holder letting tool invocations synchronize the Plugins page account card when active. */
export interface DouyinAccountHandleRef {
    current?: CliAccountHandle<DouyinAccount, DouyinOperationKind, DouyinAccountPhase, DouyinCommandId>;
}
/** Options accepted by {@link createDouyinTools}. */
export interface DouyinToolsOptions {
    readonly release: DouyinRelease;
    readonly subprocess: SubprocessRuntime;
    readonly accountHandleRef?: DouyinAccountHandleRef;
    readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}
/** Create the three Douyin Open CLI tool definitions ready for `ctx.tools.register`. */
export declare function createDouyinTools(options: DouyinToolsOptions): readonly ToolDefinition[];
//# sourceMappingURL=tools.d.ts.map