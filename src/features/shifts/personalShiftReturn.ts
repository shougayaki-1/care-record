import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';

type Scope = { userId: string; organizationId: string };
type Origin = Scope & {
  month: string; mode: 'list' | 'calendar'; shiftId: string; clientId: string;
  dateLabel: string; draftKey: string; calendarView: string;
};
let position: (Origin & { draftKeys: Set<string>; session: AbortSignal; expires: number }) | undefined;

export function rememberPersonalShift(origin: Origin) {
  position = { ...origin, draftKeys: new Set([origin.draftKey]), session: captureWorkspaceSession(), expires: Date.now() + 30 * 60 * 1000 };
}

export function personalShiftPosition(userId?: string | null, organizationId?: string) {
  return position && !position.session.aborted && position.expires > Date.now()
    && position.userId === userId && position.organizationId === organizationId ? position : undefined;
}

export function clearPersonalShift() {
  position = undefined;
}

// Only a switch initiated from a known draft may extend this tab's return path.
export function linkPersonalShiftDraft(scope: Scope & { clientId: string; shiftId: string }, source: string, destination: string) {
  const origin = personalShiftPosition(scope.userId, scope.organizationId);
  if (origin?.shiftId === scope.shiftId && origin.clientId === scope.clientId && origin.draftKeys.has(source)) {
    origin.draftKeys.add(destination);
  }
}
