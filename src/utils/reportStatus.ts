export * from '../../supabase/functions/_shared/report-status';
import { getReportStatusLabel as getContractReportStatusLabel } from '../../supabase/functions/_shared/report-status';

// The shared labels remain the CSV/backup/Edge contract. Only the ordinary
// application UI uses the human-facing wording.
export { getContractReportStatusLabel };

export function getReportStatusLabel(status: string, fallback?: string): string {
  return status === 'approved' ? '承認済み' : getContractReportStatusLabel(status, fallback);
}
