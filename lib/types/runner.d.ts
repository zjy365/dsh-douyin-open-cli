/**
 * Bounded subprocess execution, JSON envelope parsing, `--data` temp-file handling,
 * and write-safety guardrails for Douyin Open CLI.
 *
 * @module dsh-douyin-open-cli/runner
 */
import { HarnessError } from '@deepseek-ai/dsh-error';
import { type SubprocessRuntime } from '@deepseek-ai/dsh-subprocess';
import type { JsonValue } from '@deepseek-ai/dsh-util-values';
import type { DouyinRelease } from './release.ts';
import type { DouyinAccount, DouyinCliEnvelope, DouyinCredentialStatus, DouyinErrorCode, DouyinLoginFlowData, DouyinUpdateCheckData } from './types.ts';
/** Structured failure thrown by Douyin Open CLI guards and execution paths. */
export declare class DouyinCliError extends HarnessError {
    readonly details?: JsonValue;
    constructor(message: string, code: DouyinErrorCode, options?: ErrorOptions & {
        details?: JsonValue;
    });
}
/** Validated invocation plan produced by {@link prepareDouyinInvocation}. */
export interface PreparedDouyinInvocation {
    readonly argv: readonly string[];
    readonly isWrite: boolean;
    readonly dryRun: boolean;
    readonly dataPayload?: string;
}
/** Input parameters accepted by {@link prepareDouyinInvocation}. */
export interface DouyinInvocationInput {
    readonly command: readonly string[];
    readonly args?: readonly string[];
    readonly data?: string | JsonValue;
    readonly dryRun?: boolean;
    readonly yes?: boolean;
}
/** Result returned by {@link executeDouyinCli}. */
export interface DouyinCliExecResult {
    readonly exitCode: number | null;
    readonly stdout: string;
    readonly stderr: string;
    readonly envelope?: DouyinCliEnvelope;
}
/**
 * Convert an arbitrary parsed value into a lossless {@link JsonValue} safe for tool schemas and replay.
 * @param value - parsed JSON value or plain runtime data.
 * @returns normalized JSON value (`undefined` properties stripped).
 */
export declare function toLosslessJson(value: unknown): JsonValue;
/** Parse structured JSON stdout produced by `douyin-open-cli --output json`. */
export declare function parseCliEnvelope(stdout: string): DouyinCliEnvelope;
/** Validate `auth status` `data` object into a typed {@link DouyinCredentialStatus}. */
export declare function parseCredentialStatusData(rawData: unknown): DouyinCredentialStatus;
/** Validate `auth login --begin|--complete` `data` object into a typed {@link DouyinLoginFlowData}. */
export declare function parseLoginFlowData(rawData: unknown): DouyinLoginFlowData;
/** Validate `self update --check` `data` object into a typed {@link DouyinUpdateCheckData}. */
export declare function parseUpdateCheckData(rawData: unknown): DouyinUpdateCheckData;
/** Derive credential-free connector {@link DouyinAccount} state from parsed `auth status`. */
export declare function accountFromCredentialStatus(status: DouyinCredentialStatus): DouyinAccount;
/** Interpret raw CLI stdout/exit code from `auth status` into a {@link DouyinAccount}. */
export declare function accountFromStatusOutput(exitCode: number | null, stdout: string, stderr: string): DouyinAccount;
/**
 * Determine whether `command` + `args` triggers a write mutation requiring `--yes` (unless `--dry-run`).
 * @param command - command tokens without flags.
 * @param args - CLI flags passed after `command`.
 * @returns true when external state could be modified.
 */
export declare function isWriteCommand(command: readonly string[], args: readonly string[]): boolean;
/**
 * Validate a structured `douyin_cli` invocation against security, non-blocking, and write-safety rules.
 * @param input - user/model tool arguments.
 * @returns validated argv list, write classification, and serialized `--data` JSON payload if provided.
 */
export declare function prepareDouyinInvocation(input: DouyinInvocationInput): PreparedDouyinInvocation;
/**
 * Execute `douyin-open-cli` boundedly through `ctx.subprocess` with explicit release env vars
 * and optional UTF-8 no-BOM `--data` temp file handling.
 */
export declare function executeDouyinCli(options: {
    readonly subprocess: SubprocessRuntime;
    readonly release: DouyinRelease;
    readonly argv: readonly string[];
    readonly cwd?: string;
    readonly dataPayload?: string;
    readonly timeoutMs: number;
    readonly signal?: AbortSignal;
    readonly parseJson?: boolean;
}): Promise<DouyinCliExecResult>;
//# sourceMappingURL=runner.d.ts.map