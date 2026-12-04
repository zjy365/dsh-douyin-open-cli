/**
 * Douyin Open CLI plugin entrypoint for DeepSeek Harness: verified binary installation,
 * `ctx.skills` skill registration, optional `ctx.cliAccounts` Plugins UI & context integration
 * (with graceful fallback for pre-`cliAccounts` DSH releases), and `ctx.tools` execution tools.
 *
 * @module dsh-douyin-open-cli
 */
import type { Context } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
import { type DouyinConfig } from './types.ts';
export * from './account.ts';
export * from './locales.ts';
export * from './presentation.ts';
export * from './release.ts';
export * from './runner.ts';
export * from './tools.ts';
export * from './types.ts';
/** Cordis plugin name (`douyin`). */
export declare const name = "douyin";
/** Required core services available across supported DSH releases (`>=0.2.2-rc.1`). */
export declare const inject: readonly ["skills", "systemPrompt", "subprocess"];
/** Runtime configuration schema validated at plugin load. */
export declare const Config: z<Schemastery.ObjectS<NoInfer<{
    installMode: z<"auto" | "managed" | "system", "auto" | "managed" | "system", "defined">;
    channel: z<"aihsx" | "kaka" | "zhendi" | "kpznx" | "syhcb", "aihsx" | "kaka" | "zhendi" | "kpznx" | "syhcb", "plain">;
    binDir: z<string, string, "plain">;
    skillsDir: z<string, string, "plain">;
    configDir: z<string, string, "plain">;
    authDir: z<string, string, "plain">;
    loginTimeoutSeconds: z<number, number, "defined">;
    toolTimeoutMs: z<number, number, "defined">;
}>>, Schemastery.ObjectT<NoInfer<{
    installMode: z<"auto" | "managed" | "system", "auto" | "managed" | "system", "defined">;
    channel: z<"aihsx" | "kaka" | "zhendi" | "kpznx" | "syhcb", "aihsx" | "kaka" | "zhendi" | "kpznx" | "syhcb", "plain">;
    binDir: z<string, string, "plain">;
    skillsDir: z<string, string, "plain">;
    configDir: z<string, string, "plain">;
    authDir: z<string, string, "plain">;
    loginTimeoutSeconds: z<number, number, "defined">;
    toolTimeoutMs: z<number, number, "defined">;
}>>, "plain">;
/** Validate normalized {@link DouyinConfig} eagerly at plugin load (fail loud on misconfiguration). */
export declare function validateDouyinConfig(config: DouyinConfig): void;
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
export declare function apply(ctx: Context, config: DouyinConfig): void;
//# sourceMappingURL=index.d.ts.map