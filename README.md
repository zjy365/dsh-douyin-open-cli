# dsh-douyin-open-cli

[中文文档](README.zh.md) · [Plugin Directory Submission Guide](docs/SUBMISSION.md)

**Douyin Open CLI** (`douyin-open-cli`) plugin for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness). Connects Douyin Open Platform workflows — videos, comments, search, user analytics, history, and digital humans (`avatar` / `high-code-avatar`) — into DSH with pinned SHA-256 binary bootstrap, guided QR authorization on the Plugins page, structured tools, and skill discovery.

![Douyin Open CLI Preview](assets/preview-en.png)

## Features

- **Verified binary management**: Automatically locates a pre-installed `douyin-open-cli` on `PATH` / `binDir`, or downloads the pinned `1.0.1` official release (`tar.gz` / `zip` across macOS, Linux, Windows x64/arm64) with strict `Content-Length` bounds, SHA-256 digest verification, path-traversal checks, and stale-cache pruning.
- **Plugins page QR authorization (`ctx.cliAccounts`)**: Integrates directly into DSH's Plugins connector card with localized copy (`en`, `zh`, `ja`, `de`, `es`, `fr`, `pt`, `ru`), non-blocking `auth login --begin` QR link offering (restricted to `api.amemv.com`, `open.douyin.com`, `douyin.com`), polling (`--complete`), scope/expiry diagnostics, and confirmed sign-out.
- **Cross-version DSH compatibility**: Supports DSH `0.2.2-rc.*` (`cliAccounts` optional fallback via `systemPrompt.context`) as well as DSH `0.2.3-alpha.*+`.
- **Structured agent tools**:
  - `douyin_status`: Inspects binary installation state, active channel, config/auth directories, local auth/scope status, and optional `self update --check`.
  - `douyin_auth`: Non-blocking authorization steps (`status`, `begin`, `complete`, `logout`) synchronized with the Plugins UI state.
  - `douyin_cli`: Guarded command runner forcing `--output json`, UTF-8 BOM-free temporary `--data @file` payloads, and write-confirmation rules (`dryRun: true` or explicit confirmation + `yes: true`).
- **Lightweight skill indexing (`douyin`)**: Registers `skills/douyin/SKILL.md` through `@deepseek-ai/dsh-skill-filesystem` and links upstream `references/*.md` from the extracted CLI release at runtime.

## Safety & Guardrails

- **No blocking login**: `douyin_cli` rejects interactive blocking `auth login` so agents never hang waiting on stdin; interactive login uses `douyin_auth` (`begin` -> `complete`) or the Plugins page card.
- **Write confirmation**: Mutating subcommands (`video upload`, `video upload-image`, `video publish`, `comment create`, `comment reply`, `avatar create`, `avatar agreement confirm`, `avatar profile update`, `avatar biz activate|close|runtime update`, `avatar voice create`, `high-code-avatar code upload`, `high-code-avatar publish start`, and `self update` without `--check`) require `dryRun: true` or explicit confirmation (`yes: true`).
- **Disallowed options**: `--debug-unsafe` and `avatar biz` runtime value `im_group_chat` are blocked unconditionally.

## Installation

> Note: No build scripts (`prepare` / `postinstall`) are needed; prebuilt `lib/` and type declarations are included directly in the repository.

From GitHub in a DSH profile:

```sh
dsh plugin add github:zjy365/dsh-douyin-open-cli
```

Or via npm (once published):

```sh
dsh plugin add dsh-douyin-open-cli
```

## Configuration

All options belong under the `douyin` plugin row in your DSH profile config:

| Option | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `installMode` | `'auto' \| 'managed' \| 'system'` | `'auto'` | Binary discovery strategy: prefer system PATH/`binDir` then managed cache (`auto`), always use managed cache (`managed`), or system-only (`system`). |
| `channel` | `'aihsx' \| 'kaka' \| 'zhendi' \| 'kpznx' \| 'syhcb'` | — | Optional channel code persisted to `<configDir>/channel` and forwarded via `DOUYIN_OPEN_CLI_CHANNEL`. |
| `binDir` | `string` | — | Optional directory searched for a system executable or destination for `'managed'` installs. |
| `skillsDir` | `string` | — | Optional external skills directory used to read or mirror `douyin` skill files. |
| `configDir` | `string` | OS app support dir | Override for `DOUYIN_OPEN_CLI_CONFIG_DIR`. |
| `authDir` | `string` | CLI native default | Override for `DOUYIN_OPEN_CLI_AUTH_DIR`. |
| `loginTimeoutSeconds` | `integer` (`15..600`) | `180` | Deadline when polling `auth login --complete` in the Plugins page flow. |
| `toolTimeoutMs` | `integer` (`5000..600000`) | `60000` | Subprocess deadline for `douyin_status`, `douyin_auth`, and `douyin_cli`. |

## Development

```sh
pnpm install
pnpm run typecheck
pnpm run build
pnpm run test:coverage
```

## License

MIT
