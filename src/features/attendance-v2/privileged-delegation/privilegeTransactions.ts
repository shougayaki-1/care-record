import {
  evaluateAttendancePrivilegeUse, type AttendancePrivilegeReceipt, type AttendancePrivilegeUseInput,
} from './privilegeUse';

const unavailable = { status: 'unavailable' } as const;

/**
 * Internal adapter, not a DB transaction implementation. The adapter MUST lock
 * the private mode, identity, grant and result heads also locked by every
 * revocation, holder change and final writer. No network callback for commit.
 */
export interface AttendancePrivilegeTransaction<Result> {
  withLockedCommit(
    task: (lock: Readonly<{
      readFreshForCommit(): Promise<AttendancePrivilegeUseInput | null>;
      writeFinalAndAppendAudit(receipt: AttendancePrivilegeReceipt): Promise<Result>;
    }>) => Promise<Readonly<{ status: 'unavailable' }> | Readonly<{ status: 'committed'; value: Result }>>,
  ): Promise<Readonly<{ status: 'unavailable' }> | Readonly<{ status: 'committed'; value: Result }>>;
}

export async function commitWithAttendancePrivilege<Result>(
  prior: AttendancePrivilegeReceipt,
  transaction: AttendancePrivilegeTransaction<Result>,
): Promise<Readonly<{ status: 'unavailable' }> | Readonly<{ status: 'committed'; value: Result }>> {
  try {
    if (prior?.phase !== 'execute' || prior.channel === 'mcp'
      || prior.boundary === 'internal-calculation' || prior.boundary === 'employee-view' || prior.boundary === 'static-settings'
      || !['attendance-approve', 'attendance-finalize', 'payroll-finalize', 'payroll-export-formal'].includes(prior.operation)) return unavailable;
    return await transaction.withLockedCommit(async lock => {
      const fresh = await lock.readFreshForCommit();
      if (fresh?.phase !== 'commit') return unavailable;
      const decision = evaluateAttendancePrivilegeUse(fresh, prior);
      if (decision.status !== 'allowed') return unavailable;
      const value = await lock.writeFinalAndAppendAudit(decision.receipt);
      return { status: 'committed', value };
    });
  } catch {
    return unavailable;
  }
}
