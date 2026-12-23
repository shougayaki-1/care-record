import { z } from 'zod';

const uuid = z.uuid();
const version = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const date = z.iso.date();
const time = z.iso.datetime();

const stamp = z.strictObject({ id: uuid, version, from: date, until: date.nullable(),
  registeredAt: time, approvedAt: time }).refine(row =>
  (row.until === null || row.from < row.until) &&
  Date.parse(row.registeredAt) <= Date.parse(row.approvedAt));

export const identityScopeSchema = z.strictObject({
  organizationId: uuid, employerId: uuid, staffId: uuid, assignmentId: uuid,
  employmentContractId: uuid, payrollContractId: uuid, date,
});
export type CanonicalIdentityScope = z.infer<typeof identityScopeSchema>;

const receiptSchema = z.strictObject({
  scope: identityScopeSchema,
  personId: uuid,
  authorizationDate: date,
  // Exact employer/actor cumulative effective generation, not a link row ID.
  actorAuthorityVersion: version,
  incidentVersion: version.nullable(),
  actorId: uuid,
  legacyStaffId: uuid,
  employer: stamp,
  staff: stamp,
  employment: stamp,
  payroll: stamp,
  assignment: stamp,
  account: stamp,
});
export type CanonicalIdentityReceipt = z.infer<typeof receiptSchema>;
export type CanonicalPersonProof = Readonly<Pick<CanonicalIdentityReceipt, 'personId' | 'actorId'>>;
export type CanonicalSubjectProof = Readonly<{ personId: string; actorId?: string }>;
export type CanonicalIdentityResult =
  | { status: 'available'; receipt: CanonicalIdentityReceipt }
  | { status: 'unavailable' };

const unavailable = { status: 'unavailable' } as const;
const components = ['employer', 'staff', 'employment', 'payroll', 'assignment', 'account'] as const;

function sameScope(a: CanonicalIdentityScope, b: CanonicalIdentityScope): boolean {
  return a.organizationId === b.organizationId && a.employerId === b.employerId &&
    a.staffId === b.staffId && a.assignmentId === b.assignmentId &&
    a.employmentContractId === b.employmentContractId &&
    a.payrollContractId === b.payrollContractId && a.date === b.date;
}

/** Server-internal verification of facts from an exact scoped, trusted read, not admission. */
export function validateCanonicalIdentityReceipt(
  value: unknown,
  scope: CanonicalIdentityScope,
  actorId: string,
  authorizationDate: string,
): CanonicalIdentityResult {
  const parsed = receiptSchema.safeParse(value);
  if (!parsed.success) return unavailable;
  const receipt = parsed.data;
  if (!sameScope(scope, receipt.scope) || receipt.actorId !== actorId ||
    receipt.authorizationDate !== authorizationDate ||
    receipt.employer.id !== scope.employerId || receipt.staff.id !== scope.staffId ||
    receipt.employment.id !== scope.employmentContractId ||
    receipt.payroll.id !== scope.payrollContractId ||
    receipt.assignment.id !== scope.assignmentId) return unavailable;
  if (components.some(key => {
    const stamp = receipt[key];
    const day = key === 'account' ? authorizationDate : scope.date;
    return stamp.from > day || (stamp.until !== null && day >= stamp.until);
  })) return unavailable;
  return { status: 'available', receipt };
}

/** Compare independently retrieved versions; an opaque version is not a timestamp or a counter. */
export function sameCanonicalIdentity(a: CanonicalIdentityReceipt, b: CanonicalIdentityReceipt): boolean {
  return sameScope(a.scope, b.scope) && a.personId === b.personId &&
    a.actorId === b.actorId && a.legacyStaffId === b.legacyStaffId &&
    a.authorizationDate === b.authorizationDate && a.actorAuthorityVersion === b.actorAuthorityVersion &&
    a.incidentVersion === b.incidentVersion &&
    components.every(k => a[k].id === b[k].id && a[k].version === b[k].version &&
      a[k].from === b[k].from && a[k].until === b[k].until &&
      a[k].registeredAt === b[k].registeredAt && a[k].approvedAt === b[k].approvedAt);
}

/** Different verified accounts for the same person are still self. Unknown does not permit operations. */
export function classifyCanonicalSelf(
  actor: CanonicalPersonProof | null,
  subject: CanonicalSubjectProof | null,
): 'self' | 'different' | 'unavailable' {
  if (actor === null || subject === null || !uuid.safeParse(actor.actorId).success ||
    (subject.actorId !== undefined && !uuid.safeParse(subject.actorId).success) ||
    !uuid.safeParse(actor.personId).success ||
    !uuid.safeParse(subject.personId).success) return 'unavailable';
  if (actor.personId === subject.personId) return 'self';
  return actor.actorId === subject.actorId ? 'unavailable' : 'different';
}
