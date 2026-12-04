/**
 * Shared constants, configuration interfaces, CLI envelope types, and
 * credential-free account state definitions for the Douyin Open CLI plugin.
 *
 * @module dsh-douyin-open-cli/types
 */
/** Published npm package name for this plugin. */
export const DOUYIN_PLUGIN_NAME = 'dsh-douyin-open-cli';
/** Short Cordis plugin name and runtime-context stem (`douyin:cli`). */
export const DOUYIN_SHORT_NAME = 'douyin';
/** Human-readable product name shown in UI and runtime context. */
export const DOUYIN_CLI_PRODUCT = 'Douyin Open CLI';
/** Native binary program name without platform extension. */
export const DOUYIN_CLI_PROGRAM = 'douyin-open-cli';
/** Expected hosts permitted for interactive Douyin QR/OAuth pages. */
export const DOUYIN_AUTH_HOSTS = ['api.amemv.com', 'open.douyin.com', 'douyin.com'];
/** Distribution channels supported by Douyin Open CLI 1.0.x. */
export const DOUYIN_CHANNELS = ['aihsx', 'kaka', 'zhendi', 'kpznx', 'syhcb'];
/** Installation discovery strategy for the CLI binary. */
export const DOUYIN_INSTALL_MODES = ['auto', 'managed', 'system'];
//# sourceMappingURL=types.js.map