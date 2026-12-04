/**
 * Plugins page copy, operation buttons, and display presenter for Douyin Open CLI.
 *
 * @module dsh-douyin-open-cli/presentation
 */
import type { CliAccountText, CliAccountView } from '@deepseek-ai/dsh-cli-account/types';
import type { ConnectorAccountCopy, ConnectorAccountDisplay, ConnectorAccountOperation } from '@deepseek-ai/dsh-client-ui-connector-account/types';
import type { DouyinAccount, DouyinAccountPhase, DouyinCommandId, DouyinDictionaryKey, DouyinOperationKind } from './types.ts';
/** Build fixed UI copy for the Douyin Open CLI Plugins page card. */
export declare function douyinCopy(text: CliAccountText<DouyinDictionaryKey>): ConnectorAccountCopy;
/** Declare supported Plugins page account operations and success notices. */
export declare function douyinOperations(text: CliAccountText<DouyinDictionaryKey>): readonly ConnectorAccountOperation<DouyinOperationKind>[];
/** Project the current Douyin account snapshot and operation progress into a UI display model. */
export declare function douyinPresentAccount(view: CliAccountView<DouyinAccount, DouyinOperationKind, DouyinAccountPhase, DouyinCommandId>, text: CliAccountText<DouyinDictionaryKey>): ConnectorAccountDisplay;
//# sourceMappingURL=presentation.d.ts.map