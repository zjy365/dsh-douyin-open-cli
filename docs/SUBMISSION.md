# DSH Official GitHub Plugin Directory Submission Guide

This document summarizes the exact steps and CI requirements verified against [`awesome-dsh-plugin/awesome-dsh-plugin`](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) (`awesome-dsh-plugin.com`) for publishing `zjy365/dsh-douyin-open-cli`.

> **Current status**: `zjy365/dsh-douyin-open-cli` is **private** on GitHub and **no external PR has been opened**. Review everything first before flipping visibility or submitting.

## Pre-Submission Checklist

1. **Public repository & metadata (`awesome-dsh-plugin` CI gates)**:
   - Make `zjy365/dsh-douyin-open-cli` public on GitHub (`gh repo edit zjy365/dsh-douyin-open-cli --visibility public`).
   - Confirm repository topics already include `dsh-plugin` and `deepseek-harness`.
   - Note that `awesome-dsh-plugin` CI requires public repositories to be **at least 1 day old** (`GATE_EFFECTIVE_FROM` age floor in `check-submission.mjs`) when a submission PR is evaluated.
   - Confirm `package.json` includes `dsh.bundle.patch: "./cordis.patch.yml"` (and `"private"` is omitted) and `lib/` is committed cleanly so GitHub installs require no build scripts.
2. **Optional npm publish** (recommended for faster installs via npm & registry mirror):
   - Verify package name availability (`dsh-douyin-open-cli` was verified unclaimed) and run `npm publish --access public` with provenance if desired.
   - Ensure `package.json` `repository.url` matches `git+https://github.com/zjy365/dsh-douyin-open-cli.git` so `awesome-dsh-plugin`'s `probe-npm.mjs` links the npm package automatically.
3. **Optional GitHub Release tarball** (helpful if listing an explicit immutable release `.tgz`):
   - Tag `v0.1.0`, build with `npm pack`, and attach `dsh-douyin-open-cli-0.1.0.tgz` to Release `v0.1.0`.

## Directory PR Entry (`data/plugins/zjy365__dsh-douyin-open-cli.yml`)

Fork `awesome-dsh-plugin/awesome-dsh-plugin`, add **only one file** at `data/plugins/zjy365__dsh-douyin-open-cli.yml` (no YAML comments), and open a PR:

```yaml
url: https://github.com/zjy365/dsh-douyin-open-cli
name: zjy365/dsh-douyin-open-cli
category: tools
description:
  en: Operate Douyin videos, comments, search, account analytics, and digital humans via douyin-open-cli with guided QR login.
  zh: 集成 douyin-open-cli，在对话中操作抖音视频、评论、搜索、账号数据与数字人能力并支持扫码授权。
icon: https://raw.githubusercontent.com/zjy365/dsh-douyin-open-cli/main/assets/icon-180.png
```

### Validated Rules Applied Above

- Filename equals slug derived from `url`: `zjy365__dsh-douyin-open-cli.yml`.
- `name` matches `owner/repo` (`zjy365/dsh-douyin-open-cli`).
- `category` uses valid `CAT_IDS` member `tools`.
- Both `description.en` and `description.zh` are single-line strings ending cleanly.
- `icon` points to GitHub raw raster PNG (`assets/icon-180.png`, 180x180 RGBA PNG); SVG URLs are rejected for directory storefront cards.
- Preview images (`assets/preview-en.png`, `assets/preview-zh.png`) are referenced in the READMEs from GitHub-hosted paths (`github.com` / `raw.githubusercontent.com`) and may also be submitted for `data/screenshots.json` by maintainers.
