# dsh-douyin-open-cli

[English](README.md) · [官方目录上架指南](docs/SUBMISSION.md)

面向 [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) 的**抖音开放 CLI**（`douyin-open-cli`）连接器插件。将抖音开放平台能力——视频查询/上传/发布、评论读取/回复、内容与用户搜索、账号统计、浏览历史、分身数字人（`avatar` / `high-code-avatar`）以及扫码授权——集成到 DSH 对话与插件面板中。

![抖音开放 CLI 预览](assets/preview-zh.png)

## 核心特性

- **校验安全的 CLI 管理**：支持 `auto` / `managed` / `system` 模式；自动查找 `binDir` / `PATH` 中的 `douyin-open-cli`，或在缺失时从官方发布源下载固定 `1.0.1` 版本（覆盖 macOS / Linux / Windows x64 与 arm64），严格校验 `Content-Length`、SHA-256 摘要及压缩包路径安全，并自动清理过期缓存版本。
- **插件页引导扫码授权（`ctx.cliAccounts`）**：完整接入 DSH 插件页账号卡片（内置 8 种语言词典），使用非阻塞 `auth login --begin` 生成授权链接（仅放行 `api.amemv.com`、`open.douyin.com`、`douyin.com`）并轮询 `--complete` 状态，支持权限缺失/过期检测与二次确认退出登录。
- **跨版本 DSH 兼容**：兼容 DSH `0.2.2-rc.*`（在未加载 `cliAccounts` 时通过 `ctx.systemPrompt.context` 提供回退 CLI 上下文）与 `0.2.3-alpha.*` 及以上版本。
- **结构化工具集**：
  - `douyin_status`：查看 CLI 安装来源与版本、活跃 `channel`、配置/凭据目录、当前登录与权限缺失状态，并可选检查 `self update --check`。
  - `douyin_auth`：提供非阻塞 `status`、`begin`、`complete`、`logout` 操作，并与插件页卡片实时同步。
  - `douyin_cli`：安全执行任意抖音开放 CLI 子命令，自动启用 `--output json`，将 `--data` 写为跨平台无 BOM UTF-8 临时文件，并强制执行写确认与禁止规则。
- **轻量 Skill 索引（`douyin`）**：通过 `@deepseek-ai/dsh-skill-filesystem` 暴露精简入口 `skills/douyin/SKILL.md`，并在运行时自动关联官方压缩包解出的 `references/*.md`。

## 安全策略与护栏

- **禁止阻塞式登录**：`douyin_cli` 会拒绝未带 `--begin` 或 `--complete` 的阻塞式 `auth login`，交互登录统一通过 `douyin_auth` 或插件页完成。
- **写操作必须确认**：`video upload`、`video upload-image`、`video publish`、`comment create`、`comment reply`、`avatar create`、`avatar agreement confirm`、`avatar profile update`、`avatar biz activate|close|runtime update`、`avatar voice create`、`high-code-avatar code upload`、`high-code-avatar publish start` 及不带 `--check` 的 `self update`，未传 `dryRun: true` 时必须经过用户确认并显式传入 `yes: true`。
- **禁用高危参数**：无条件拦截 `--debug-unsafe` 以及 `avatar biz` 中的 `im_group_chat`。

## 安装

> 本仓库已提交预构建的 `lib/` 与类型声明文件，无需构建脚本（无 `prepare` / `postinstall`），安装时不会触发构建授权提示。

在 DSH profile 中从 GitHub 安装：

```sh
dsh plugin add github:zjy365/dsh-douyin-open-cli
```

或在发布到 npm 后安装：

```sh
dsh plugin add dsh-douyin-open-cli
```

## 配置项

在 profile 的 `douyin` 插件配置中支持以下字段：

| 字段 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `installMode` | `'auto' \| 'managed' \| 'system'` | `'auto'` | CLI 解析模式：优先使用系统安装并在缺失时托管安装（`auto`）、仅使用托管缓存（`managed`）或仅使用系统版本（`system`）。 |
| `channel` | `'aihsx' \| 'kaka' \| 'zhendi' \| 'kpznx' \| 'syhcb'` | — | 可选渠道标识，会写入 `<configDir>/channel` 并通过 `DOUYIN_OPEN_CLI_CHANNEL` 传入子进程。 |
| `binDir` | `string` | — | 自定义 `douyin-open-cli` 可执行文件目录；在 `managed` 模式下也作为二进制落地目录。 |
| `skillsDir` | `string` | — | 自定义外部 skills 目录，用于读取已有 `references` 或同步写入 `douyin` Skill。 |
| `configDir` | `string` | 系统默认配置目录 | 覆盖 `DOUYIN_OPEN_CLI_CONFIG_DIR`。 |
| `authDir` | `string` | CLI 默认凭据目录 | 覆盖 `DOUYIN_OPEN_CLI_AUTH_DIR`。 |
| `loginTimeoutSeconds` | `integer` (`15..600`) | `180` | 插件页扫码轮询超时时间（秒）。 |
| `toolTimeoutMs` | `integer` (`5000..600000`) | `60000` | `douyin_status`、`douyin_auth`、`douyin_cli` 的默认子进程超时（毫秒）。 |

## 本地开发与测试

```sh
pnpm install
pnpm run typecheck
pnpm run build
pnpm run test:coverage
```

## 开源协议

MIT
