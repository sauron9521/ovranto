import {
  HistoryExportError,
  prepareWorkoutHistory,
  type ExportFormat,
} from '@ovranto/api-client/history-export';
import { readWebAccount } from '@shared/api/account-read';
import { webApi } from '@shared/api/client';

export function exportWorkoutHistory(
  owner: string,
  format: ExportFormat,
  signal: AbortSignal,
  progress: (count: number, total: number) => void,
) {
  return prepareWorkoutHistory({
    api: webApi,
    owner,
    format,
    signal,
    progress,
    current: () => !signal.aborted,
    async verifyOwner(signal) {
      const { data, response } = await readWebAccount(signal);
      if (response.status !== 200) throw new HistoryExportError(response.status);
      if (data?.id !== owner) throw new HistoryExportError('owner');
    },
  });
}
