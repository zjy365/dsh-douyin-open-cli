import { chmod, mkdir, readFile, readlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DOUYIN_RELEASE,
  DouyinRelease,
  binaryFileName,
  isDouyinChannel,
  platformKey,
  resolveDouyinAuthDir,
  resolveDouyinConfigDir,
} from '../src/release.ts'
import { buildTestArchive, defaultDouyinConfig, withTempDir } from './harness.ts'

describe('release utilities', () => {
  it('maps supported platforms and architectures accurately', () => {
    expect(platformKey('darwin', 'arm64')).toBe('darwin-arm64')
    expect(platformKey('darwin', 'x64')).toBe('darwin-x64')
    expect(platformKey('linux', 'arm64')).toBe('linux-arm64')
    expect(platformKey('linux', 'x64')).toBe('linux-x64')
    expect(platformKey('win32', 'x64')).toBe('win32-x64')
    expect(platformKey('win32', 'arm64')).toBe('win32-arm64')
    expect(() => platformKey('freebsd', 'x64')).toThrow(/Unsupported platform\/architecture/)
  })

  it('computes executable names and OS config/auth paths', () => {
    expect(binaryFileName('darwin')).toBe('douyin-open-cli')
    expect(binaryFileName('win32')).toBe('douyin-open-cli.exe')

    expect(resolveDouyinConfigDir(undefined, 'darwin', {}, '/Users/demo')).toBe(
      '/Users/demo/Library/Application Support/douyin-open-cli',
    )
    expect(resolveDouyinConfigDir(undefined, 'linux', { XDG_CONFIG_HOME: '/xdg/cfg' }, '/home/demo')).toBe(
      '/xdg/cfg/douyin-open-cli',
    )
    expect(resolveDouyinConfigDir(undefined, 'linux', {}, '/home/demo')).toBe('/home/demo/.config/douyin-open-cli')
    expect(resolveDouyinConfigDir(undefined, 'win32', { APPDATA: 'C:\\Roaming' }, 'C:\\Users\\demo')).toContain(
      'douyin-open-cli',
    )
    expect(resolveDouyinConfigDir('/custom/cfg', 'linux', { DOUYIN_OPEN_CLI_CONFIG_DIR: '/env/cfg' })).toBe(
      '/custom/cfg',
    )

    expect(resolveDouyinAuthDir(undefined, {})).toBeUndefined()
    expect(resolveDouyinAuthDir(undefined, { DOUYIN_OPEN_CLI_AUTH_DIR: '/tmp/auth' })).toBe('/tmp/auth')
    expect(resolveDouyinAuthDir('/override/auth', { DOUYIN_OPEN_CLI_AUTH_DIR: '/tmp/auth' })).toBe('/override/auth')
  })

  it('validates Douyin channel identifiers', () => {
    expect(isDouyinChannel('aihsx')).toBe(true)
    expect(isDouyinChannel('kaka')).toBe(true)
    expect(isDouyinChannel('zhendi')).toBe(true)
    expect(isDouyinChannel('kpznx')).toBe(true)
    expect(isDouyinChannel('syhcb')).toBe(true)
    expect(isDouyinChannel('unknown')).toBe(false)
  })
})

describe('DouyinRelease', () => {
  const originalAssets = { ...DOUYIN_RELEASE.assets }

  afterEach(() => {
    for (const key of Object.keys(originalAssets) as (keyof typeof originalAssets)[]) {
      ;(DOUYIN_RELEASE.assets as Record<string, unknown>)[key] = originalAssets[key]
    }
  })

  it('persists configured channel atomically and builds process env', async () => {
    await withTempDir(async (dir) => {
      const release = new DouyinRelease({
        config: defaultDouyinConfig({
          channel: 'zhendi',
          configDir: join(dir, 'cfg'),
          authDir: join(dir, 'auth'),
        }),
        cacheRoot: join(dir, 'cache'),
        homeDir: dir,
      })

      await release.syncChannel()
      expect(await readFile(join(dir, 'cfg', 'channel'), 'utf8')).toBe('zhendi\n')
      expect(await release.readConfiguredOrSavedChannel()).toBe('zhendi')
      expect(release.envForProcess()).toEqual({
        DOUYIN_OPEN_CLI_CHANNEL: 'zhendi',
        DOUYIN_OPEN_CLI_CONFIG_DIR: join(dir, 'cfg'),
        DOUYIN_OPEN_CLI_AUTH_DIR: join(dir, 'auth'),
        DOUYIN_OPEN_CLI_SKILLS_DIR: join(dir, 'cache', 'skills'),
      })
    })
  })

  it('discovers system CLI prioritizing binDir over PATH and skips non-executable files', async () => {
    await withTempDir(async (dir) => {
      const binDir = join(dir, 'custom-bin')
      const pathDir = join(dir, 'path-bin')
      await mkdir(binDir, { recursive: true })
      await mkdir(pathDir, { recursive: true })

      const binFile = join(binDir, 'douyin-open-cli')
      const pathFile = join(pathDir, 'douyin-open-cli')
      await writeFile(binFile, '#!/bin/sh\necho nonexec\n', 'utf8')
      await chmod(binFile, 0o644)
      await writeFile(pathFile, '#!/bin/sh\necho ok\n', 'utf8')
      await chmod(pathFile, 0o755)

      const release = new DouyinRelease({
        config: defaultDouyinConfig({ binDir, installMode: 'system' }),
        cacheRoot: join(dir, 'cache'),
        homeDir: dir,
        platform: 'linux',
        arch: 'x64',
        env: { PATH: pathDir },
      })

      expect(await release.detectSystemCli()).toBe(pathFile)

      await chmod(binFile, 0o755)
      expect(await release.detectSystemCli()).toBe(binFile)
    })
  })

  it('downloads, verifies SHA-256, extracts tar.gz, links references, and prunes stale releases', async () => {
    await withTempDir(async (dir) => {
      const archive = await buildTestArchive({
        kind: 'tar.gz',
        executableName: 'douyin-open-cli',
      })
      ;(DOUYIN_RELEASE.assets as Record<string, unknown>)['linux-arm64'] = {
        filename: 'douyin-open-cli-test-linux-arm64.tar.gz',
        bytes: archive.bytes,
        sha256: archive.sha256,
        kind: 'tar.gz',
      }

      const staleVersionDir = join(dir, 'cache', 'releases', '0.9.9')
      await mkdir(staleVersionDir, { recursive: true })

      let fetchCalls = 0
      const release = new DouyinRelease({
        config: defaultDouyinConfig({ installMode: 'managed', skillsDir: join(dir, 'extra-skills') }),
        cacheRoot: join(dir, 'cache'),
        homeDir: dir,
        platform: 'linux',
        arch: 'arm64',
        fetchImpl: async () => {
          fetchCalls += 1
          return new Response(new Uint8Array(archive.buffer), {
            status: 200,
            headers: { 'content-length': String(archive.bytes) },
          })
        },
      })

      // Concurrent installs share one network fetch.
      const [exeA, exeB] = await Promise.all([release.install(), release.install()])
      expect(exeA).toBe(exeB)
      expect(fetchCalls).toBe(1)
      expect(release.ready()).toBe(true)
      expect(await release.isReady()).toBe(true)

      const linkTarget = await readlink(join(release.skillRoot, 'douyin', 'references'))
      expect(linkTarget).toContain('skills/douyin-open-cli/references')
      expect(await readFile(join(dir, 'extra-skills', 'douyin', 'SKILL.md'), 'utf8')).toContain(
        'name: douyin',
      )

      // Old version pruned cleanly.
      await expect(readFile(staleVersionDir)).rejects.toThrow()
    })
  })

  it('verifies SHA-256 and extracts win32 zip releases without path traversal', async () => {
    await withTempDir(async (dir) => {
      const archive = await buildTestArchive({
        kind: 'zip',
        executableName: 'douyin-open-cli.exe',
      })
      ;(DOUYIN_RELEASE.assets as Record<string, unknown>)['win32-x64'] = {
        filename: 'douyin-open-cli-test-windows-amd64.zip',
        bytes: archive.bytes,
        sha256: archive.sha256,
        kind: 'zip',
      }

      const release = new DouyinRelease({
        config: defaultDouyinConfig({ installMode: 'managed' }),
        cacheRoot: join(dir, 'cache'),
        homeDir: dir,
        platform: 'win32',
        arch: 'x64',
        fetchImpl: async () =>
          new Response(new Uint8Array(archive.buffer), {
            status: 200,
            headers: { 'content-length': String(archive.bytes) },
          }),
      })

      const exe = await release.install()
      expect(exe.endsWith('douyin-open-cli.exe')).toBe(true)
      expect(await readFile(exe, 'utf8')).toContain('node')
      expect(await release.hasReferencesOnDisk()).toBe(true)
    })
  })

  it('rejects SHA-256 mismatches, Content-Length tampering, and path traversal archives', async () => {
    await withTempDir(async (dir) => {
      const badArchive = await buildTestArchive({
        kind: 'zip',
        executableName: 'douyin-open-cli.exe',
        extraEntries: { '../../escape.txt': 'pwn' },
      })
      ;(DOUYIN_RELEASE.assets as Record<string, unknown>)['win32-arm64'] = {
        filename: 'evil.zip',
        bytes: badArchive.bytes,
        sha256: '0'.repeat(64),
        kind: 'zip',
      }

      const hashFailRelease = new DouyinRelease({
        config: defaultDouyinConfig({ installMode: 'managed' }),
        cacheRoot: join(dir, 'c1'),
        homeDir: dir,
        platform: 'win32',
        arch: 'arm64',
        fetchImpl: async () => new Response(new Uint8Array(badArchive.buffer), { status: 200 }),
      })
      await expect(hashFailRelease.install()).rejects.toThrow(/SHA-256 verification failed/)

      // Now match hash so traversal guard inside unzip executes.
      ;(DOUYIN_RELEASE.assets as Record<string, unknown>)['win32-arm64'] = {
        filename: 'evil.zip',
        bytes: badArchive.bytes,
        sha256: badArchive.sha256,
        kind: 'zip',
      }
      await expect(hashFailRelease.install()).rejects.toThrow(/path traversal/)

      // Mismatched Content-Length stops before buffering.
      const lenFailRelease = new DouyinRelease({
        config: defaultDouyinConfig({ installMode: 'managed' }),
        cacheRoot: join(dir, 'c2'),
        homeDir: dir,
        platform: 'win32',
        arch: 'arm64',
        fetchImpl: async () =>
          new Response(new Uint8Array(badArchive.buffer), {
            status: 200,
            headers: { 'content-length': '999999' },
          }),
      })
      await expect(lenFailRelease.install()).rejects.toThrow(/Content-Length/)
    })
  })

  it('fails clearly in system mode when executable is absent', async () => {
    await withTempDir(async (dir) => {
      const release = new DouyinRelease({
        config: defaultDouyinConfig({ installMode: 'system' }),
        cacheRoot: join(dir, 'cache'),
        homeDir: dir,
        env: { PATH: join(dir, 'empty-path') },
      })

      const state = await release.inspectState()
      expect(state.installed).toBe(false)
      await expect(release.install()).rejects.toThrow(/installMode is "system"/)
    })
  })
})
