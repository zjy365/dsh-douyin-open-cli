/**
 * Douyin Open CLI plugin entrypoint for DeepSeek Harness: verified binary installation,
 * `ctx.skills` skill registration, optional `ctx.cliAccounts` Plugins UI & context integration
 * (with graceful fallback for pre-`cliAccounts` DSH releases), and `ctx.tools` execution tools.
 *
 * @module dsh-douyin-open-cli
 */
import { HarnessError } from '@deepseek-ai/dsh-error';
import * as SkillFilesystem from '@deepseek-ai/dsh-skill-filesystem';
import z from '@deepseek-ai/schemastery';
import { createDouyinAccountRegistration } from "./account.js";
import { DOUYIN_DICTIONARIES } from "./locales.js";
import { douyinCopy, douyinOperations, douyinPresentAccount } from "./presentation.js";
import { DOUYIN_RELEASE, DouyinRelease, isDouyinChannel } from "./release.js";
import { createDouyinTools } from "./tools.js";
import { DOUYIN_AUTH_HOSTS, DOUYIN_CHANNELS, DOUYIN_CLI_PRODUCT, DOUYIN_CLI_PROGRAM, DOUYIN_INSTALL_MODES, DOUYIN_PLUGIN_NAME, DOUYIN_SHORT_NAME, } from "./types.js";
export * from "./account.js";
export * from "./locales.js";
export * from "./presentation.js";
export * from "./release.js";
export * from "./runner.js";
export * from "./tools.js";
export * from "./types.js";
/** Cordis plugin name (`douyin`). */
export const name = DOUYIN_SHORT_NAME;
/** Required core services available across supported DSH releases (`>=0.2.2-rc.1`). */
export const inject = ['skills', 'systemPrompt', 'subprocess'];
const FALLBACK_CLI_CONTEXT_ORDER = 220;
/** Runtime configuration schema validated at plugin load. */
export const Config = z.object({
    installMode: z
        .union([...DOUYIN_INSTALL_MODES])
        .default('auto')
        .description('CLI installation discovery strategy: auto, managed, or system.'),
    channel: z
        .union([...DOUYIN_CHANNELS])
        .description(`Optional Douyin channel identifier (${DOUYIN_CHANNELS.join(', ')}).`),
    binDir: z.string().description('Optional directory containing or receiving douyin-open-cli binary.'),
    skillsDir: z.string().description('Optional external skills root used to share/read Douyin skill references.'),
    configDir: z.string().description('Optional override for DOUYIN_OPEN_CLI_CONFIG_DIR.'),
    authDir: z.string().description('Optional override for DOUYIN_OPEN_CLI_AUTH_DIR.'),
    loginTimeoutSeconds: z
        .number()
        .default(180)
        .description('QR login confirmation polling deadline in seconds (15-600).'),
    toolTimeoutMs: z
        .number()
        .default(60_000)
        .description('Subprocess timeout budget in milliseconds for model-triggered CLI calls (5000-600000).'),
});
function validateDirectoryOption(value, optionName) {
    if (value === undefined)
        return;
    if (value.trim() === '' || value.includes('\0')) {
        throw new HarnessError(`Invalid ${optionName} directory configuration.`, 'INVALID_INPUT');
    }
}
/** Validate normalized {@link DouyinConfig} eagerly at plugin load (fail loud on misconfiguration). */
export function validateDouyinConfig(config) {
    if (config.channel !== undefined && !isDouyinChannel(config.channel)) {
        throw new HarnessError(`Invalid Douyin channel ${JSON.stringify(config.channel)}. Supported channels: ${DOUYIN_CHANNELS.join(', ')}.`, 'CHANNEL_INVALID');
    }
    validateDirectoryOption(config.binDir, 'binDir');
    validateDirectoryOption(config.skillsDir, 'skillsDir');
    validateDirectoryOption(config.configDir, 'configDir');
    validateDirectoryOption(config.authDir, 'authDir');
    if (!Number.isInteger(config.loginTimeoutSeconds) ||
        config.loginTimeoutSeconds < 15 ||
        config.loginTimeoutSeconds > 600) {
        throw new HarnessError('loginTimeoutSeconds must be an integer between 15 and 600.', 'INVALID_INPUT');
    }
    if (!Number.isInteger(config.toolTimeoutMs) || config.toolTimeoutMs < 5000 || config.toolTimeoutMs > 600_000) {
        throw new HarnessError('toolTimeoutMs must be an integer between 5000 and 600000.', 'INVALID_INPUT');
    }
}
function formatFallbackCliContext(executable, platform) {
    const escaped = platform === 'win32'
        ? `'${executable.replaceAll("'", "''")}'`
        : `'${executable.replaceAll("'", "'\\''")}'`;
    return `${DOUYIN_CLI_PRODUCT} (${DOUYIN_CLI_PROGRAM}) is available at ${escaped}. Prefer the douyin_status, douyin_auth, and douyin_cli tools, or invoke the exact executable path above with --output json.`;
}
/**
 * Register the Douyin Open CLI plugin capabilities onto Cordis `ctx`:
 * - `SkillFilesystem` pointing at the verified runtime skill bundle
 * - Optional `ctx.cliAccounts` integration for Plugins page QR authorization and CLI path context
 * - Fallback `ctx.systemPrompt.context` + eager background setup on DSH builds without `cliAccounts`
 * - Model-facing tools (`douyin_status`, `douyin_auth`, `douyin_cli`) whenever `ctx.tools` is present
 *
 * @param ctx - Cordis plugin context with `skills`, `systemPrompt`, and `subprocess`.
 * @param config - Validated plugin configuration.
 */
export function apply(ctx, config) {
    validateDouyinConfig(config);
    const profileContext = ctx.get('profileContext');
    const release = new DouyinRelease({
        config,
        subprocess: ctx.subprocess,
        ...(profileContext?.home === undefined ? {} : { dshHome: profileContext.home }),
        ...(profileContext?.name === undefined ? {} : { profileName: profileContext.name }),
    });
    // Materialize `skills/douyin/SKILL.md` synchronously so `SkillFilesystem` finds it at boot.
    release.ensureSkillEntrySync();
    ctx.plugin(SkillFilesystem, {
        providerName: DOUYIN_SHORT_NAME,
        includeDefaultRoots: false,
        watch: true,
        bundledSkillDir: release.skillRoot,
    });
    const accountHandleRef = {};
    let disposed = false;
    let fallbackDispose;
    const registerFallbackContext = () => {
        if (disposed || fallbackDispose !== undefined)
            return;
        if (ctx.get('cliAccounts') !== undefined)
            return;
        fallbackDispose = ctx.systemPrompt.context({
            name: `${DOUYIN_SHORT_NAME}:cli`,
            order: FALLBACK_CLI_CONTEXT_ORDER,
            required: true,
            interpolate: false,
            text: () => {
                if (!release.ready())
                    return '';
                return formatFallbackCliContext(release.executable, release.platform);
            },
        });
    };
    const clearFallbackContext = () => {
        if (fallbackDispose === undefined)
            return;
        const dispose = fallbackDispose;
        fallbackDispose = undefined;
        dispose();
    };
    ctx.effect(() => {
        const controller = new AbortController();
        let inflight;
        if (ctx.get('cliAccounts') === undefined) {
            registerFallbackContext();
        }
        if (config.installMode !== 'system') {
            inflight = release.install(controller.signal).catch((_bgError) => {
                // Defer surface errors to explicit `douyin_status` / `cliAccounts` checks.
            });
        }
        else {
            inflight = release
                .detectSystemCli(controller.signal)
                .then(async (found) => {
                if (found !== undefined)
                    await release.assembleSkillBundle();
            })
                .catch((_bgError) => { });
        }
        return async () => {
            disposed = true;
            controller.abort(new DOMException('Douyin plugin disposed', 'AbortError'));
            clearFallbackContext();
            if (inflight !== undefined)
                await inflight;
        };
    }, 'douyin: release lifecycle');
    ctx.inject(['cliAccounts'], (scope) => {
        clearFallbackContext();
        const registration = createDouyinAccountRegistration({
            release,
            subprocess: ctx.subprocess,
        });
        scope.effect(() => {
            const handle = scope.cliAccounts.register(registration);
            accountHandleRef.current = handle;
            return async () => {
                if (accountHandleRef.current === handle) {
                    delete accountHandleRef.current;
                }
                await handle.dispose();
                if (!disposed)
                    registerFallbackContext();
            };
        }, 'douyin: cliAccounts registration');
    });
    ctx.inject(['tools'], (scope) => {
        const tools = createDouyinTools({
            release,
            subprocess: ctx.subprocess,
            accountHandleRef,
        });
        scope.effect(() => {
            const disposers = tools.map((tool) => scope.tools.register(tool));
            return () => {
                for (const dispose of disposers)
                    dispose();
            };
        }, 'douyin: tool registration');
    });
    // Keep reference to metadata constants cleanly reachable for runtime & type consumers.
    void DOUYIN_PLUGIN_NAME;
    void DOUYIN_RELEASE;
    void DOUYIN_AUTH_HOSTS;
    void DOUYIN_DICTIONARIES;
    void douyinCopy;
    void douyinOperations;
    void douyinPresentAccount;
}
//# sourceMappingURL=index.js.map