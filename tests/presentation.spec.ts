import type { CliAccountText } from '@deepseek-ai/dsh-cli-account/types'
import { describe, expect, it } from 'vitest'

type LocalizedText = string | { readonly [key: string]: string | undefined }

function textEn(text: LocalizedText | undefined): string {
  if (typeof text === 'string') return text
  return text?.en ?? ''
}
import { DOUYIN_DICTIONARIES } from '../src/locales.ts'
import { douyinCopy, douyinOperations, douyinPresentAccount } from '../src/presentation.ts'
import type { DouyinCredentialStatus, DouyinDictionaryKey } from '../src/types.ts'
import { makeView } from './harness.ts'

const enText: CliAccountText<DouyinDictionaryKey> = (key, params) => {
  let msg = DOUYIN_DICTIONARIES.en[key]
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      msg = msg.replaceAll(`{${k}}`, v)
    }
  }
  return { en: msg }
}

const dummyStatus: DouyinCredentialStatus = {
  credentialStatus: 'valid',
  loggedIn: true,
  tokenExpired: false,
  credentialsMissing: false,
  tokenMissing: false,
  scopeInsufficient: false,
  missingScopes: ['video.create', 'user_info'],
  scopeMetadataMissing: false,
  reauthorizationRequired: true,
  reauthorizationReason: 'scope_upgrade',
  requiredScopes: [],
  requestedScopes: [],
}

describe('DOUYIN_DICTIONARIES and account presentation', () => {
  it('defines all dictionary keys consistently across all 8 locales', () => {
    const expectedKeys = Object.keys(DOUYIN_DICTIONARIES.en).sort()
    const locales = Object.keys(DOUYIN_DICTIONARIES)
    expect(locales).toEqual(expect.arrayContaining(['en', 'zh', 'ja', 'de', 'es', 'fr', 'pt', 'ru']))

    for (const loc of locales) {
      const dict = DOUYIN_DICTIONARIES[loc]
      expect(Object.keys(dict ?? {}).sort()).toEqual(expectedKeys)
      for (const value of Object.values(dict ?? {})) {
        expect(typeof value).toBe('string')
        expect(value.trim().length).toBeGreaterThan(0)
      }
    }
  })

  it('builds localized copy and operations metadata', () => {
    const copy = douyinCopy(enText)
    expect(textEn(copy.title)).toBe('Douyin Open CLI')
    expect(textEn(copy.activation.connect)).toBe('Sign in')

    const ops = douyinOperations(enText)
    expect(ops.map((o) => o.kind)).toEqual(['check', 'sign-in', 'reauthorize', 'sign-out'])
  })

  it('presents active checking, cancelling, preparing, and QR authorization phases', () => {
    expect(
      douyinPresentAccount(
        makeView({
          operation: { id: 'op-1' as never, kind: 'check', phase: 'checking', cancellable: false },
        }),
        enText,
      ).phase,
    ).toBe('checking')

    expect(
      textEn(
        douyinPresentAccount(
          makeView({
            operation: { id: 'op-2' as never, kind: 'sign-in', phase: 'cancelling', cancellable: false },
          }),
          enText,
        ).status,
      ),
    ).toContain('Cancelling')

    const preparing = douyinPresentAccount(
      makeView({
        operation: { id: 'op-3' as never, kind: 'check', phase: 'preparing', cancellable: true },
      }),
      enText,
    )
    expect(preparing.phase).toBe('connecting')
    expect(preparing.buttons[0]?.command).toEqual({ kind: 'cancel' })

    const authorizing = douyinPresentAccount(
      makeView({
        operation: {
          id: 'op-4' as never,
          kind: 'sign-in',
          phase: 'authorizing',
          cancellable: true,
          authorizationUrl: 'https://api.amemv.com/qr',
        },
      }),
      enText,
    )
    expect(authorizing.buttons.map((b) => b.command.kind)).toEqual(['open', 'cancel'])
  })

  it('presents all settled account states and attaches confirmation for sign-out', () => {
    const notInstalled = douyinPresentAccount(makeView({ account: { kind: 'not-installed' } }), enText)
    expect(notInstalled.phase).toBe('unavailable')

    const signedOut = douyinPresentAccount(makeView({ account: { kind: 'signed-out' } }), enText)
    expect(signedOut.phase).toBe('disconnected')
    expect(signedOut.connect).toEqual({ kind: 'start', operation: 'sign-in' })

    const connected = douyinPresentAccount(
      makeView({
        account: {
          kind: 'connected',
          openId: 'open_1234567890abcdef',
          expiresAt: '2027-02-01T00:00:00Z',
          status: dummyStatus,
        },
      }),
      enText,
    )
    expect(connected.phase).toBe('connected')
    expect(textEn(connected.status)).toContain('open_1…cdef')
    expect(textEn(connected.notes[0]?.text)).toContain('2027-02-01')
    expect(connected.buttons.find((b) => b.command.kind === 'start' && b.command.operation === 'sign-out')?.confirm).toBeDefined()

    const attention = douyinPresentAccount(
      makeView({ account: { kind: 'attention', reason: 'missing-scopes', status: dummyStatus } }),
      enText,
    )
    expect(textEn(attention.status)).toContain('2')

    const expired = douyinPresentAccount(
      makeView({ account: { kind: 'attention', reason: 'expired', status: dummyStatus } }),
      enText,
    )
    expect(textEn(expired.status)).toContain('expired')

    const reauth = douyinPresentAccount(
      makeView({ account: { kind: 'attention', reason: 'reauthorize', status: dummyStatus } }),
      enText,
    )
    expect(textEn(reauth.status)).toContain('scope_upgrade')

    const connectedPlain = douyinPresentAccount(
      makeView({ account: { kind: 'connected', status: dummyStatus } }),
      enText,
    )
    expect(connectedPlain.notes).toEqual([])
    expect(textEn(connectedPlain.status)).toContain('Connected')

    const authNoUrl = douyinPresentAccount(
      makeView({
        operation: { id: 'op-4b' as never, kind: 'reauthorize', phase: 'reauthorizing', cancellable: true },
      }),
      enText,
    )
    expect(authNoUrl.buttons.map((b) => b.command.kind)).toEqual(['cancel'])

    const unhealthy = douyinPresentAccount(
      makeView({
        account: { kind: 'unhealthy', message: 'bad config' },
        result: {
          id: 'op-5' as never,
          kind: 'check',
          outcome: 'failed',
          failure: { command: 'status', exitCode: 1 },
        },
      }),
      enText,
    )
    expect(unhealthy.phase).toBe('unavailable')
    expect(textEn(unhealthy.failure?.text)).toContain('status')
  })
})
