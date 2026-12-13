import {
  HistoryExportError,
  prepareWorkoutHistory,
  readWorkoutResult,
  type ExportFormat,
} from '@ovranto/api-client/history-export';
import { readWebAccount } from '@shared/api/account-read';
import { webApi } from '@shared/api/client';

function webScope(owner: string, signal: AbortSignal) {
  return {
    api: webApi,
    signal,
    current: () => !signal.aborted,
    async verifyOwner(signal: AbortSignal) {
      const { data, response } = await readWebAccount(signal);
      if (response.status !== 200) throw new HistoryExportError(response.status);
      if (data?.id !== owner) throw new HistoryExportError('owner');
    },
  };
}

export function exportWorkoutResult(
  owner: string,
  id: string,
  locale: 'uk' | 'en',
  signal: AbortSignal,
) {
  return readWorkoutResult({ ...webScope(owner, signal), id, locale });
}

export function exportWorkoutHistory(
  owner: string,
  format: ExportFormat,
  signal: AbortSignal,
  progress: (count: number, total: number) => void,
) {
  return prepareWorkoutHistory({
    ...webScope(owner, signal),
    owner,
    format,
    progress,
  });
}
