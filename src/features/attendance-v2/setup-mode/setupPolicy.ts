/** Initial setup is not an AttendanceFeatureMode capability or a source of authority. */
export const ATTENDANCE_V2_SETUP_ONLY_MODE = 'setup-only' as const;

const setupOperations = [
  'register-initial-identity',
  'register-office-binding',
  'designate-initial-responsible',
] as const;
export type AttendanceV2SetupOperation = (typeof setupOperations)[number];

export function isAttendanceV2SetupOperation(operation: unknown): operation is AttendanceV2SetupOperation {
  return setupOperations.some(allowed => operation === allowed);
}

/**
 * Mode/epoch guard for scoped setup ports. No access, UI admission or write may
 * rely on this alone: the actual setup path must attest the actor, organization,
 * independent decision and scope, and recheck all evidence in its own transaction.
 */
export function isAttendanceV2SetupModeCurrent(
  mode: unknown,
  modeVersion: unknown,
  expectedModeVersion: unknown,
  operation: unknown,
): boolean {
  return mode === ATTENDANCE_V2_SETUP_ONLY_MODE
    && typeof modeVersion === 'number' && Number.isSafeInteger(modeVersion) && modeVersion > 0
    && modeVersion === expectedModeVersion && isAttendanceV2SetupOperation(operation);
}
