/** #510 server policy facts; scopes do not come from client claims or V1 roles. */
export type JstPeriod = Readonly<{ from: string; until: string }>;

/** Independent #509 versions; binding is the #510 office/group evidence. Never fold versions by max or sum. */
export type CanonicalPrivilegePin = Readonly<{
  employer: number;
  staff: number | null;
  employment: number | null;
  payroll: number | null;
  assignment: number | null;
  account: number | null;
  /** Independent accrued issuance history through the authorization day. Equality only. */
  accountAuthority: number | null;
  incident: number | null;
  binding: number;
}>;

export type AttendancePrivilegeActor = Readonly<{
  actorId: string;
  personId: string;
  identityVersion: number;
  canonical: CanonicalPrivilegePin;
  active: boolean;
  officeMembership: boolean;
  organizationId: string;
  employerId: string;
  officeId: string;
}>;

type Site = Readonly<{
  organizationId: string;
  employerId: string;
  officeId: string;
  period: JstPeriod;
}>;

export type AttendancePrivilegeScope = Site & (
  | Readonly<{ kind: 'office-settings' }>
  | Readonly<{
    kind: 'worker';
    groupId: string | null;
    staffId: string;
    personId: string;
    employmentContractId: string;
    payrollContractId: string | null;
    assignmentId: string;
  }>
);

/** Resolved at one authoritative generation, including an affirmative by-kind match. */
export type AttendancePrivilegeTarget = Readonly<{
  scope: AttendancePrivilegeScope;
  identityVersion: number;
  canonical: CanonicalPrivilegePin;
  authoritativePeriod: JstPeriod;
}>;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const civilDate = /^\d{4}-\d{2}-\d{2}$/u;
const workerKeys = ['groupId', 'staffId', 'personId', 'employmentContractId', 'payrollContractId', 'assignmentId'] as const;

export function privilegeId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value);
}

export function privilegeVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

export function isPrivilegeJstDate(value: unknown): value is string {
  if (typeof value !== 'string' || !civilDate.test(value) || value.startsWith('0000-')) return false;
  const dt = new Date(value + 'T00:00:00.000Z');
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

export function isPrivilegePeriod(value: JstPeriod | null | undefined): value is JstPeriod {
  return !!value && isPrivilegeJstDate(value.from) && isPrivilegeJstDate(value.until) && value.from < value.until;
}

export function containsPrivilegePeriod(outer: JstPeriod, inner: JstPeriod): boolean {
  return isPrivilegePeriod(outer) && isPrivilegePeriod(inner) && outer.from <= inner.from && inner.until <= outer.until;
}

export function isPrivilegeActiveAt(period: JstPeriod, onDate: string): boolean {
  return isPrivilegePeriod(period) && isPrivilegeJstDate(onDate) && period.from <= onDate && onDate < period.until;
}

const canonicalKeys = ['employer','staff','employment','payroll','assignment','account','accountAuthority','incident','binding'] as const;

export function isPrivilegeCanonicalPin(pin: CanonicalPrivilegePin | undefined, worker: boolean, actor = false): pin is CanonicalPrivilegePin {
  if (!pin || !privilegeVersion(pin.employer) || !privilegeVersion(pin.binding)
    || !canonicalKeys.every(key => pin[key] === null || privilegeVersion(pin[key]))) return false;
  if (!worker && !actor) return [pin.staff, pin.employment, pin.payroll, pin.assignment, pin.account, pin.accountAuthority, pin.incident].every(v => v === null);
  return privilegeVersion(pin.staff) && privilegeVersion(pin.employment) && privilegeVersion(pin.assignment)
    && (actor ? privilegeVersion(pin.account) && privilegeVersion(pin.accountAuthority)
      : pin.account === null && pin.accountAuthority === null);
}

export function samePrivilegeCanonicalPin(a: CanonicalPrivilegePin | undefined, b: CanonicalPrivilegePin | undefined): boolean {
  return !!a && !!b && canonicalKeys.every(key => a[key] === b[key]);
}

export function isPrivilegeActorFact(actor: AttendancePrivilegeActor | null | undefined): actor is AttendancePrivilegeActor {
  return !!actor && privilegeId(actor.actorId) && privilegeId(actor.personId)
    && privilegeId(actor.organizationId) && privilegeId(actor.employerId) && privilegeId(actor.officeId)
    && privilegeVersion(actor.identityVersion) && isPrivilegeCanonicalPin(actor.canonical,true,true) && actor.active === true && actor.officeMembership === true;
}

export function samePrivilegeOffice(actor: AttendancePrivilegeActor, scope: Site) {
  return isPrivilegeActorFact(actor) && actor.organizationId === scope.organizationId
    && actor.employerId === scope.employerId && actor.officeId === scope.officeId;
}

export function isPrivilegeScope(scope: AttendancePrivilegeScope | null | undefined): scope is AttendancePrivilegeScope {
  return !!scope && privilegeId(scope.organizationId) && privilegeId(scope.employerId) && privilegeId(scope.officeId)
    && isPrivilegePeriod(scope.period)
    && (scope.kind === 'office-settings' ? !workerKeys.some(key => Object.hasOwn(scope, key))
      : scope.kind === 'worker' && workerKeys.every(key => {
        const id = scope[key];
        return ((key === 'groupId' || key === 'payrollContractId') && id === null) || privilegeId(id);
      }));
}

export function coversPrivilegeScope(outer: AttendancePrivilegeScope, inner: AttendancePrivilegeScope): boolean {
  if (!isPrivilegeScope(outer) || !isPrivilegeScope(inner) || outer.kind !== inner.kind
    || outer.organizationId !== inner.organizationId || outer.employerId !== inner.employerId || outer.officeId !== inner.officeId
    || !containsPrivilegePeriod(outer.period, inner.period)) return false;
  return outer.kind === 'office-settings'
    || (inner.kind === 'worker' && workerKeys.every(key => outer[key] === inner[key]));
}

export function samePrivilegeScope(left: AttendancePrivilegeScope, right: AttendancePrivilegeScope): boolean {
  return coversPrivilegeScope(left, right) && coversPrivilegeScope(right, left);
}

/** Copy only allowlisted fields so an internal receipt never forwards data or claim messages. */
export function snapshotPrivilegeScope(scope: AttendancePrivilegeScope): AttendancePrivilegeScope {
  const common = {
    organizationId: scope.organizationId, employerId: scope.employerId, officeId: scope.officeId,
    period: { from: scope.period.from, until: scope.period.until },
  };
  return scope.kind === 'office-settings' ? { ...common, kind: 'office-settings' } : {
    ...common, kind: 'worker', groupId: scope.groupId, staffId: scope.staffId, personId: scope.personId,
    employmentContractId: scope.employmentContractId, payrollContractId: scope.payrollContractId,
    assignmentId: scope.assignmentId,
  };
}
