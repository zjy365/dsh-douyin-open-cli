/**
 * Model-facing tools (`douyin_status`, `douyin_auth`, `douyin_cli`) registered with `ctx.tools`.
 *
 * @module dsh-douyin-open-cli/tools
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { assertNever } from '@deepseek-ai/dsh-util-values';
import { sleepWithSignal } from "./account.js";
import { DouyinCliError, accountFromCredentialStatus, executeDouyinCli, parseCredentialStatusData, parseLoginFlowData, parseUpdateCheckData, prepareDouyinInvocation, toLosslessJson, } from "./runner.js";
const QR_SECURITY_NOTICE = 'This QR code grants access to your Douyin account permissions. Only scan or open it when initiating login directly.';
function renderJsonBlock(value) {
    return [{ type: 'text', text: JSON.stringify(value, null, 2) }];
}
/** Create the three Douyin Open CLI tool definitions ready for `ctx.tools.register`. */
export function createDouyinTools(options) {
    const { release, subprocess, accountHandleRef } = options;
    const sleep = options.sleep ?? sleepWithSignal;
    const syncAccount = (account) => {
        accountHandleRef?.current?.publish(account);
    };
    const runStatusCheck = async (signal) => {
        const execRes = await executeDouyinCli({
            subprocess,
            release,
            argv: ['auth', 'status', '--output', 'json'],
            timeoutMs: release.config.toolTimeoutMs,
            ...(signal === undefined ? {} : { signal }),
        });
        if (execRes.envelope === undefined) {
            throw new DouyinCliError('auth status returned empty JSON output.', 'INVALID_OUTPUT');
        }
        if (!execRes.envelope.ok) {
            if (execRes.envelope.error.code === 'AUTH_REQUIRED') {
                syncAccount({ kind: 'signed-out' });
                return {
                    loggedIn: false,
                    credentialStatus: 'missing',
                    tokenExpired: false,
                    missingScopes: [],
                    reauthorizationRequired: true,
                    reauthorizationReason: execRes.envelope.error.message,
                };
            }
            throw new DouyinCliError(execRes.envelope.error.message || 'auth status failed.', 'EXECUTION_FAILED', { details: toLosslessJson(execRes.envelope.error) });
        }
        const status = parseCredentialStatusData(execRes.envelope.data);
        syncAccount(accountFromCredentialStatus(status));
        return status;
    };
    const statusTool = defineTool({
        name: 'douyin_status',
        description: 'Inspect Douyin Open CLI installation, pinned version, active channel, config/auth directories, and local Douyin authorization state (non-secret).',
        isConcurrencySafe: () => true,
        parameters: {
            ensureInstalled: {
                type: 'boolean',
                description: 'Download and verify the pinned Douyin Open CLI release if missing in auto/managed mode.',
            },
            checkUpdate: {
                type: 'boolean',
                description: 'Also run `self update --check` to compare local and upstream CLI versions.',
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    installed: { type: 'boolean' },
                    source: { type: 'string', enum: ['system', 'managed', 'none'] },
                    installMode: { type: 'string', enum: ['auto', 'managed', 'system'] },
                    pinnedVersion: { type: 'string' },
                    executable: { type: 'string' },
                    channel: { type: 'string' },
                    configDir: { type: 'string' },
                    authDir: { type: 'string' },
                    skillRoot: { type: 'string' },
                    referencesAvailable: { type: 'boolean' },
                    loggedIn: { type: 'boolean' },
                    credentialStatus: { type: 'string' },
                    openId: { type: 'string' },
                    expiresAt: { type: 'string' },
                    tokenExpired: { type: 'boolean' },
                    missingScopes: { type: 'array', items: { type: 'string' } },
                    reauthorizationRequired: { type: 'boolean' },
                    reauthorizationReason: { type: 'string' },
                    updateCheck: { type: 'json' },
                },
            },
            render: (_args, value) => renderJsonBlock(value),
        },
        presentCall: () => ({
            card: 'generic',
            kind: 'read',
            title: 'Check Douyin Open CLI status',
        }),
        presentResult: (_args, result) => result.isError
            ? undefined
            : { card: 'generic', title: 'Checked Douyin Open CLI status' },
        async execute(args, exec) {
            if (args.ensureInstalled === true) {
                await release.install(exec.signal);
            }
            await release.syncChannel();
            const state = await release.inspectState(exec.signal);
            if (!state.installed) {
                syncAccount({ kind: 'not-installed' });
                return {
                    installed: false,
                    source: state.source,
                    installMode: state.installMode,
                    pinnedVersion: state.pinnedVersion,
                    ...(state.channel === undefined ? {} : { channel: state.channel }),
                    configDir: state.configDir,
                    ...(state.authDir === undefined ? {} : { authDir: state.authDir }),
                    skillRoot: state.skillRoot,
                    referencesAvailable: state.referencesAvailable,
                    loggedIn: false,
                    credentialStatus: 'cli_not_installed',
                    tokenExpired: false,
                    missingScopes: [],
                    reauthorizationRequired: false,
                };
            }
            const authStatus = await runStatusCheck(exec.signal);
            let updateCheck;
            if (args.checkUpdate === true) {
                const updateRes = await executeDouyinCli({
                    subprocess,
                    release,
                    argv: ['self', 'update', '--check'],
                    timeoutMs: release.config.toolTimeoutMs,
                    signal: exec.signal,
                });
                if (updateRes.envelope?.ok) {
                    updateCheck = toLosslessJson(parseUpdateCheckData(updateRes.envelope.data));
                }
            }
            return {
                installed: true,
                source: state.source,
                installMode: state.installMode,
                pinnedVersion: state.pinnedVersion,
                ...(state.executable === undefined ? {} : { executable: state.executable }),
                ...(state.channel === undefined ? {} : { channel: state.channel }),
                configDir: state.configDir,
                ...(state.authDir === undefined ? {} : { authDir: state.authDir }),
                skillRoot: state.skillRoot,
                referencesAvailable: state.referencesAvailable,
                loggedIn: authStatus.loggedIn,
                credentialStatus: authStatus.credentialStatus,
                ...('openId' in authStatus && authStatus.openId !== undefined ? { openId: authStatus.openId } : {}),
                ...('expiresAt' in authStatus && authStatus.expiresAt !== undefined
                    ? { expiresAt: authStatus.expiresAt }
                    : {}),
                tokenExpired: authStatus.tokenExpired,
                missingScopes: [...authStatus.missingScopes],
                reauthorizationRequired: authStatus.reauthorizationRequired,
                ...(authStatus.reauthorizationReason === undefined
                    ? {}
                    : { reauthorizationReason: authStatus.reauthorizationReason }),
                ...(updateCheck === undefined ? {} : { updateCheck }),
            };
        },
    });
    const authTool = defineTool({
        name: 'douyin_auth',
        description: 'Manage non-blocking Douyin Open CLI authorization (`status`, `begin` for QR link/image generation, `complete` to poll pending QR confirmation, or `logout`).',
        isConcurrencySafe: (raw) => typeof raw === 'object' && raw !== null && raw.action === 'status',
        parameters: {
            action: {
                type: 'string',
                enum: ['status', 'begin', 'complete', 'logout'],
                required: true,
                description: 'Authorization step: status, begin QR login, complete pending login, or logout.',
            },
            force: {
                type: 'boolean',
                description: 'Force a fresh QR flow (`--force`) when action is "begin" to renew or expand scopes.',
            },
            timeoutSeconds: {
                type: 'integer',
                description: 'Maximum seconds for "complete" to poll before returning pending state (default 15, max 120).',
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    action: { type: 'string', enum: ['status', 'begin', 'complete', 'logout'] },
                    loggedIn: { type: 'boolean' },
                    status: { type: 'string' },
                    openId: { type: 'string' },
                    expiresAt: { type: 'string' },
                    verificationUrl: { type: 'string' },
                    qrImagePath: { type: 'string' },
                    retryAfterSeconds: { type: 'number' },
                    missingScopes: { type: 'array', items: { type: 'string' } },
                    reauthorizationRequired: { type: 'boolean' },
                    notice: { type: 'string' },
                },
            },
            render: (_args, value) => renderJsonBlock(value),
        },
        presentCall: (raw) => {
            const action = typeof raw === 'object' && raw !== null && typeof raw.action === 'string'
                ? raw.action
                : 'auth';
            return {
                card: 'generic',
                kind: action === 'status' ? 'read' : 'execute',
                title: `Douyin auth: ${action}`,
            };
        },
        async execute(args, exec) {
            await release.syncChannel();
            switch (args.action) {
                case 'status': {
                    const status = await runStatusCheck(exec.signal);
                    return {
                        action: 'status',
                        loggedIn: status.loggedIn,
                        status: status.credentialStatus,
                        ...('openId' in status && status.openId !== undefined ? { openId: status.openId } : {}),
                        ...('expiresAt' in status && status.expiresAt !== undefined ? { expiresAt: status.expiresAt } : {}),
                        missingScopes: [...status.missingScopes],
                        reauthorizationRequired: status.reauthorizationRequired,
                    };
                }
                case 'begin': {
                    const beginArgs = ['auth', 'login', '--begin', '--output', 'json', ...(args.force === true ? ['--force'] : [])];
                    const res = await executeDouyinCli({
                        subprocess,
                        release,
                        argv: beginArgs,
                        timeoutMs: release.config.toolTimeoutMs,
                        signal: exec.signal,
                    });
                    if (res.envelope === undefined || !res.envelope.ok) {
                        const msg = res.envelope?.ok === false ? res.envelope.error.message : 'Failed to start QR login.';
                        throw new DouyinCliError(msg, 'EXECUTION_FAILED');
                    }
                    const data = parseLoginFlowData(res.envelope.data);
                    if (data.loggedIn) {
                        const refreshed = await runStatusCheck(exec.signal);
                        return {
                            action: 'begin',
                            loggedIn: refreshed.loggedIn,
                            status: refreshed.credentialStatus,
                            ...('openId' in refreshed && refreshed.openId !== undefined ? { openId: refreshed.openId } : {}),
                            ...('expiresAt' in refreshed && refreshed.expiresAt !== undefined
                                ? { expiresAt: refreshed.expiresAt }
                                : {}),
                            missingScopes: [...refreshed.missingScopes],
                            reauthorizationRequired: refreshed.reauthorizationRequired,
                        };
                    }
                    return {
                        action: 'begin',
                        loggedIn: false,
                        status: data.status ?? 'pending',
                        ...(data.verificationUrl === undefined ? {} : { verificationUrl: data.verificationUrl }),
                        ...(data.qrImagePath === undefined ? {} : { qrImagePath: data.qrImagePath }),
                        ...(data.retryAfterSeconds === undefined
                            ? data.intervalSeconds === undefined
                                ? {}
                                : { retryAfterSeconds: data.intervalSeconds }
                            : { retryAfterSeconds: data.retryAfterSeconds }),
                        notice: QR_SECURITY_NOTICE,
                    };
                }
                case 'complete': {
                    const waitBudgetSec = Math.min(120, Math.max(0, args.timeoutSeconds ?? 15));
                    const deadline = Date.now() + waitBudgetSec * 1000;
                    while (true) {
                        const pollRes = await executeDouyinCli({
                            subprocess,
                            release,
                            argv: ['auth', 'login', '--complete', '--output', 'json'],
                            timeoutMs: release.config.toolTimeoutMs,
                            signal: exec.signal,
                        });
                        if (pollRes.envelope === undefined) {
                            throw new DouyinCliError('auth login --complete returned empty output.', 'INVALID_OUTPUT');
                        }
                        if (!pollRes.envelope.ok) {
                            if (pollRes.envelope.error.retryable === true && Date.now() < deadline) {
                                await sleep(2000, exec.signal);
                                continue;
                            }
                            throw new DouyinCliError(pollRes.envelope.error.message || 'auth login --complete failed.', pollRes.envelope.error.code === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'EXECUTION_FAILED', { details: toLosslessJson(pollRes.envelope.error) });
                        }
                        const data = parseLoginFlowData(pollRes.envelope.data);
                        if (data.loggedIn) {
                            const refreshed = await runStatusCheck(exec.signal);
                            return {
                                action: 'complete',
                                loggedIn: refreshed.loggedIn,
                                status: refreshed.credentialStatus,
                                ...('openId' in refreshed && refreshed.openId !== undefined ? { openId: refreshed.openId } : {}),
                                ...('expiresAt' in refreshed && refreshed.expiresAt !== undefined
                                    ? { expiresAt: refreshed.expiresAt }
                                    : {}),
                                missingScopes: [...refreshed.missingScopes],
                                reauthorizationRequired: refreshed.reauthorizationRequired,
                            };
                        }
                        const intervalSec = Math.max(1, data.retryAfterSeconds ?? data.intervalSeconds ?? 2);
                        const remaining = deadline - Date.now();
                        if (remaining <= 0) {
                            return {
                                action: 'complete',
                                loggedIn: false,
                                status: data.status ?? 'pending',
                                ...(data.verificationUrl === undefined ? {} : { verificationUrl: data.verificationUrl }),
                                ...(data.qrImagePath === undefined ? {} : { qrImagePath: data.qrImagePath }),
                                retryAfterSeconds: intervalSec,
                                notice: QR_SECURITY_NOTICE,
                            };
                        }
                        await sleep(Math.min(intervalSec * 1000, remaining), exec.signal);
                    }
                }
                case 'logout': {
                    const outRes = await executeDouyinCli({
                        subprocess,
                        release,
                        argv: ['auth', 'logout', '--output', 'json'],
                        timeoutMs: release.config.toolTimeoutMs,
                        signal: exec.signal,
                    });
                    if (outRes.envelope === undefined || !outRes.envelope.ok) {
                        const msg = outRes.envelope?.ok === false ? outRes.envelope.error.message : 'Logout failed.';
                        throw new DouyinCliError(msg, 'EXECUTION_FAILED');
                    }
                    syncAccount({ kind: 'signed-out' });
                    return {
                        action: 'logout',
                        loggedIn: false,
                        status: 'signed_out',
                    };
                }
                default:
                    return assertNever(args.action, 'douyin_auth.action');
            }
        },
    });
    const cliTool = defineTool({
        name: 'douyin_cli',
        description: 'Execute any Douyin Open CLI command safely with structured JSON output (`--output json`), UTF-8 `--data` temp files, and write-confirmation guardrails (`dryRun: true` or confirmed `yes: true`).',
        isConcurrencySafe: (raw) => {
            if (typeof raw === 'object' && raw !== null) {
                const input = raw;
                if (!Array.isArray(input.command) || !input.command.every((x) => typeof x === 'string')) {
                    return false;
                }
                const args = Array.isArray(input.args)
                    ? input.args.filter((x) => typeof x === 'string')
                    : [];
                const cmd = input.command[0];
                if (cmd === 'auth' || cmd === 'self')
                    return false;
                try {
                    const prepared = prepareDouyinInvocation({
                        command: input.command,
                        args,
                        dryRun: input.dryRun === true,
                        yes: true,
                    });
                    return !prepared.isWrite || prepared.dryRun;
                }
                catch (_invalid) {
                    return false;
                }
            }
            return false;
        },
        parameters: {
            command: {
                type: 'array',
                items: { type: 'string' },
                required: true,
                description: 'Subcommand tokens without flags, e.g. ["video", "list"] or ["comment", "reply-list"].',
            },
            args: {
                type: 'array',
                items: { type: 'string' },
                description: 'CLI flags and values (omit --output, --data, and --debug-unsafe).',
            },
            data: {
                oneOf: [
                    { type: 'string' },
                    { type: 'object', additionalProperties: true },
                ],
                description: 'OpenAPI JSON object or JSON string sent cleanly via a temporary UTF-8 --data @file.',
            },
            dryRun: {
                type: 'boolean',
                description: 'Pass --dry-run to preview write mutations without sending.',
            },
            yes: {
                type: 'boolean',
                description: 'Pass --yes to confirm write mutations after explicit user approval.',
            },
            timeoutMs: {
                type: 'integer',
                description: 'Optional execution timeout override in milliseconds (5000..600000).',
            },
        },
        output: {
            schema: {
                type: 'object',
                additionalProperties: false,
                properties: {
                    ok: { type: 'boolean' },
                    command: { type: 'array', items: { type: 'string' } },
                    exitCode: { oneOf: [{ type: 'integer' }, { type: 'null' }] },
                    dryRun: { type: 'boolean' },
                    data: { type: 'json' },
                    stdout: { type: 'string' },
                    stderr: { type: 'string' },
                },
            },
            render: (_args, value) => renderJsonBlock(value),
        },
        presentCall: (raw) => {
            const cmd = typeof raw === 'object' && raw !== null && Array.isArray(raw.command)
                ? raw.command.filter((x) => typeof x === 'string').join(' ')
                : 'douyin-open-cli';
            const kind = cmd.startsWith('search') ? 'search' : 'execute';
            return {
                card: 'generic',
                kind,
                title: `Douyin CLI: ${cmd || 'command'}`,
            };
        },
        async execute(args, exec) {
            const timeoutMs = args.timeoutMs !== undefined
                ? Math.min(600_000, Math.max(5_000, args.timeoutMs))
                : release.config.toolTimeoutMs;
            const prepared = prepareDouyinInvocation({
                command: args.command,
                ...(args.args === undefined ? {} : { args: args.args }),
                ...(args.data === undefined ? {} : { data: args.data }),
                ...(args.dryRun === undefined ? {} : { dryRun: args.dryRun }),
                ...(args.yes === undefined ? {} : { yes: args.yes }),
            });
            await release.syncChannel();
            const res = await executeDouyinCli({
                subprocess,
                release,
                argv: prepared.argv,
                ...(prepared.dataPayload === undefined ? {} : { dataPayload: prepared.dataPayload }),
                timeoutMs,
                signal: exec.signal,
                parseJson: prepared.argv.includes('--output') || args.command[0] === 'self',
            });
            if (res.envelope !== undefined && !res.envelope.ok) {
                const mappedCode = res.envelope.error.code === 'AUTH_REQUIRED' ? 'AUTH_REQUIRED' : 'EXECUTION_FAILED';
                if (mappedCode === 'AUTH_REQUIRED') {
                    syncAccount({ kind: 'signed-out' });
                }
                throw new DouyinCliError(res.envelope.error.message || `Douyin command failed (${res.envelope.error.code}).`, mappedCode, { details: toLosslessJson(res.envelope.error) });
            }
            if (res.exitCode !== 0) {
                throw new DouyinCliError(res.stderr.trim() || `Douyin command exited with status ${res.exitCode}.`, 'EXECUTION_FAILED');
            }
            return {
                ok: true,
                command: [...args.command],
                exitCode: res.exitCode,
                dryRun: prepared.dryRun,
                ...(res.envelope === undefined
                    ? { stdout: res.stdout }
                    : { data: toLosslessJson(res.envelope.data) }),
                ...(res.stderr.trim() === '' ? {} : { stderr: res.stderr.trim() }),
            };
        },
    });
    return [statusTool, authTool, cliTool];
}
//# sourceMappingURL=tools.js.map