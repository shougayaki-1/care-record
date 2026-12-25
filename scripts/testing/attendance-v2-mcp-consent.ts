/** Synthetic adapter retained for the original #286 evidence tests. */
import { evaluateAttendanceMcpConsent, type AttendanceMcpConsentInput } from '../../src/features/attendance-v2/payroll-mcp/attendanceMcpConsent';

export type SyntheticMcpRequest = AttendanceMcpConsentInput;

export function evaluateSyntheticMcpConsent(request: SyntheticMcpRequest) {
  const decision = evaluateAttendanceMcpConsent(request);
  return decision.permittedByMcpConsent ? { permittedByMcpFixture: true } as const : {
    permittedByMcpFixture: false, reason: decision.reason,
  } as const;
}
