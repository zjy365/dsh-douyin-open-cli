/**
 * Plugins page copy, operation buttons, and display presenter for Douyin Open CLI.
 *
 * @module dsh-douyin-open-cli/presentation
 */
import { assertNever } from '@deepseek-ai/dsh-util-values';
function maskOpenId(openId) {
    const trimmed = openId.trim();
    if (trimmed.length <= 12)
        return trimmed;
    return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}
/** Build fixed UI copy for the Douyin Open CLI Plugins page card. */
export function douyinCopy(text) {
    return {
        title: text('section.title'),
        hint: text('section.hint'),
        activation: {
            title: text('section.activationTitle'),
            body: text('section.activationBody'),
            connect: text('op.signIn.label'),
        },
    };
}
/** Declare supported Plugins page account operations and success notices. */
export function douyinOperations(text) {
    return [
        { kind: 'check', notice: text('op.check.success') },
        { kind: 'sign-in', notice: text('op.signIn.success') },
        { kind: 'reauthorize', notice: text('op.reauthorize.success') },
        { kind: 'sign-out', notice: text('op.signOut.success') },
    ];
}
/** Project the current Douyin account snapshot and operation progress into a UI display model. */
export function douyinPresentAccount(view, text) {
    if (view.operation !== undefined) {
        const phase = view.operation.phase;
        if (phase === 'checking') {
            return {
                phase: 'checking',
                status: text('state.checking'),
                buttons: [],
                notes: [],
            };
        }
        if (phase === 'cancelling') {
            return {
                phase: 'checking',
                status: text('state.cancelling'),
                buttons: [],
                notes: [],
            };
        }
        if (phase === 'preparing') {
            return {
                phase: 'connecting',
                status: text('state.preparing'),
                buttons: [{ label: text('action.cancel'), command: { kind: 'cancel' }, variant: 'ghost' }],
                notes: [],
            };
        }
        const promptKey = phase === 'reauthorizing' ? 'state.reauthorizing' : 'state.authorizing';
        return {
            phase: 'connecting',
            status: text(promptKey),
            detail: text('state.openLinkHint'),
            buttons: [
                ...(view.operation.authorizationUrl !== undefined
                    ? [{ label: text('action.open'), command: { kind: 'open' }, variant: 'primary' }]
                    : []),
                { label: text('action.cancel'), command: { kind: 'cancel' }, variant: 'ghost' },
            ],
            notes: [],
        };
    }
    const failure = view.result?.outcome === 'failed'
        ? {
            text: text('state.unhealthy', {
                message: view.result.failure?.command ?? view.result.kind,
            }),
        }
        : undefined;
    const account = view.account;
    switch (account.kind) {
        case 'not-installed':
            return {
                phase: 'unavailable',
                badge: text('badge.unavailable'),
                status: text('state.notInstalled'),
                buttons: [{ label: text('action.retry'), command: { kind: 'start', operation: 'check' }, variant: 'primary' }],
                notes: [],
                ...(failure === undefined ? {} : { failure }),
            };
        case 'signed-out':
            return {
                phase: 'disconnected',
                status: text('state.signedOut'),
                connect: { kind: 'start', operation: 'sign-in' },
                buttons: [
                    { label: text('op.signIn.label'), command: { kind: 'start', operation: 'sign-in' }, variant: 'primary' },
                    { label: text('action.refresh'), command: { kind: 'start', operation: 'check' }, variant: 'ghost' },
                ],
                notes: [],
                ...(failure === undefined ? {} : { failure }),
            };
        case 'connected':
            return {
                phase: 'connected',
                badge: text('badge.connected'),
                status: account.openId !== undefined
                    ? text('state.connectedWithOpenId', { openId: maskOpenId(account.openId) })
                    : text('state.connected'),
                buttons: [
                    { label: text('op.reauthorize.label'), command: { kind: 'start', operation: 'reauthorize' }, variant: 'ghost' },
                    { label: text('action.refresh'), command: { kind: 'start', operation: 'check' }, variant: 'ghost' },
                    {
                        label: text('op.signOut.label'),
                        command: { kind: 'start', operation: 'sign-out' },
                        variant: 'ghost',
                        confirm: {
                            title: text('op.signOut.confirmTitle'),
                            body: text('op.signOut.confirmBody'),
                            label: text('op.signOut.confirmLabel'),
                        },
                    },
                ],
                notes: account.expiresAt !== undefined
                    ? [{ text: text('note.expiresAt', { expiresAt: account.expiresAt }) }]
                    : [],
                ...(failure === undefined ? {} : { failure }),
            };
        case 'attention': {
            const description = account.reason === 'expired'
                ? text('state.expired')
                : account.reason === 'missing-scopes'
                    ? text('state.missingScopes', { count: String(account.status.missingScopes.length) })
                    : text('state.reauthorize', { reason: account.status.reauthorizationReason ?? 'reauthorization_required' });
            return {
                phase: 'disconnected',
                badge: text('badge.attention'),
                status: description,
                connect: { kind: 'start', operation: 'reauthorize' },
                buttons: [
                    { label: text('op.reauthorize.label'), command: { kind: 'start', operation: 'reauthorize' }, variant: 'primary' },
                    { label: text('action.refresh'), command: { kind: 'start', operation: 'check' }, variant: 'ghost' },
                    {
                        label: text('op.signOut.label'),
                        command: { kind: 'start', operation: 'sign-out' },
                        variant: 'ghost',
                        confirm: {
                            title: text('op.signOut.confirmTitle'),
                            body: text('op.signOut.confirmBody'),
                            label: text('op.signOut.confirmLabel'),
                        },
                    },
                ],
                notes: [],
                ...(failure === undefined ? {} : { failure }),
            };
        }
        case 'unhealthy':
            return {
                phase: 'unavailable',
                badge: text('badge.unavailable'),
                status: text('state.unhealthy', { message: account.message }),
                buttons: [{ label: text('action.retry'), command: { kind: 'start', operation: 'check' }, variant: 'primary' }],
                notes: [],
                ...(failure === undefined ? {} : { failure }),
            };
        default:
            return assertNever(account, 'douyinPresentAccount');
    }
}
//# sourceMappingURL=presentation.js.map