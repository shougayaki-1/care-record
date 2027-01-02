// Navigation and user-copy coordinates only. Authorization is checked by the
// existing Web and MCP handlers; no monetary values enter these strings.
import { payrollHref } from './location';

export type PayrollCoordinates = { staffId: string; contractId: string; periodStart: string; periodEnd: string };
export type PayrollOperationCoordinate = PayrollCoordinates & { operation: string; request: string; unknown?: boolean };
export const payrollCoordinate = (organization_id: string, period: PayrollCoordinates) => ({
  organization_id, staff_id: period.staffId, contract_id: period.contractId,
  period_start: period.periodStart, period_end: period.periodEnd,
});
export function payrollConsentHref(period: PayrollCoordinates, statement?: string) {
  const params = new URLSearchParams({
    payrollStaff: period.staffId, payrollContract: period.contractId,
    payrollStart: period.periodStart, payrollEnd: period.periodEnd,
  });
  if (statement) params.set('payrollStatement', statement);
  return '/app/attendance-v2/me/connector?' + params;
}
export function payrollTargetReturn(period: PayrollCoordinates, statement?: string) {
  const end = new Date(period.periodEnd + 'T00:00:00Z');
  end.setUTCDate(end.getUTCDate() - 1);
  return payrollHref({ month: end.toISOString().slice(0, 7), staff: period.staffId,
    filter: period.periodStart + '_' + period.periodEnd, page: 0, status: 'all',
    row: [period.staffId, period.contractId, period.periodStart, period.periodEnd].join('/'), statement });
}
