import 'server-only';

import { isManualWorkDate } from './manualIntervalInput';
import { readManualOwnEntry } from './manualOwnEntryWeb';

export const MANUAL_DAY_ENTRY = '/app/attendance-v2/me/manual';
type ManualReadPorts = Parameters<typeof readManualOwnEntry>[1];
const unavailable = { state: 'unavailable' } as const;

export async function resolveColdManualDayEntry(selection: unknown, ports: ManualReadPorts, now = new Date()) {
  if (!ports.permitted()) return unavailable;
  const shifted = new Date(now.getTime() + 9 * 3_600_000);
  if (!Number.isFinite(shifted.getTime())) return unavailable;
  const today = shifted.toISOString().slice(0, 10);
  const requested = selection === undefined ? today : selection;
  // The case date is the only input. An invalid, repeated or future date is
  // rejected before a workspace, source setting, receipt or data lookup.
  if (!isManualWorkDate(requested) || requested > today) return unavailable;
  const day = await readManualOwnEntry(requested, ports);
  if (!ports.permitted() || (day.state !== 'ready' && (day.state !== 'submitted' || day.review?.state === 'unknown'))) {
    return unavailable;
  }
  // No aggregates, identity, auth pin, notes or submission details travel to
  // the selector. The destination authorizes and reads the day anew.
  return selection === undefined ? { state: 'choose', today } as const
    : { state: 'open', href: `${MANUAL_DAY_ENTRY}/${requested}` } as const;
}
