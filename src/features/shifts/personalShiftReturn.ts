import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';

type Scope = { userId: string; organizationId: string };
type Origin = Scope & {
  month: string; mode: 'list' | 'calendar'; shiftId: string; clientId: string;
  dateLabel: string; draftKey: string; calendarView: string;
};
let position: (Origin & { session: AbortSignal; expires: number }) | undefined;

export function rememberPersonalShift(origin: Origin) {
  position = { ...origin, session: captureWorkspaceSession(), expires: Date.now() + 30 * 60 * 1000 };
}

export function personalShiftPosition(userId?: string | null, organizationId?: string) {
  return position && !position.session.aborted && position.expires > Date.now()
    && position.userId === userId && position.organizationId === organizationId ? position : undefined;
}

export function clearPersonalShift() {
  position = undefined;
}
