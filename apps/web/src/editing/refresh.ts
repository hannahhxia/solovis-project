/** Turns a page's reload into what a row editor needs. */
import type { Read } from '../api/use-read';
import type { Entry } from '../api/client';
import type { Refresh } from './use-entry-editor';

export function refreshFrom<T>(
  reload: Read<T>['reload'],
  entryIn: (data: T) => Entry | undefined,
): Refresh {
  return async () => {
    const result = await reload();
    return result.ok ? { ok: true, entry: entryIn(result.data) ?? null } : { ok: false };
  };
}
