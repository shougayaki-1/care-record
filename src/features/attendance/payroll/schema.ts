import 'server-only';
import { z } from 'zod';
import { statementDetail } from '@/features/attendance-v2/ordinary-payroll-candidate/statement';

const id = z.uuid();
const iso = z.iso.date();
const at = z.iso.datetime({ offset: true });
const name = z.string();
const pin = z.string().regex(/^[a-f0-9]{64}$/u);
const amount = z.int().nonnegative();
const price = z.string().regex(/^(0|[1-9][0-9]{0,8})(\.[0-9]{1,18})?$/u);
const premium = z.int().nonnegative().max(100_000).nullable();
const rate = price.nullable();
const item = z.strictObject({
  label: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u),
  kind: z.enum(['allowance', 'expense']),
  unit: z.enum(['fixed', 'day', 'hour', 'visit', 'shift', 'km', 'actual']),
  rateYen: price,
});
const policy = z.strictObject({
  source: z.enum(['internal', 'external-confirmed']),
  closingDay: z.int().min(0).max(30), shortMonth: z.enum(['last', 'hold']),
  unit: z.enum(['hour', 'split', 'day', 'month']),
  baseYen: rate, visitYen: rate, internalYen: rate, supplementYen: rate,
  premiumBasisYen: rate, premiumBps: z.tuple([premium, premium, premium, premium]),
  leave: z.enum(['hold', 'included-monthly', 'hour']), leaveYen: rate,
  partial: z.enum(['hold', 'actual', 'full']),
  rounding: z.enum(['none', 'confirmed-final-yen-ceiling']),
  items: z.array(item).max(32),
});
const facts = z.strictObject({
  reference: z.string().trim().min(1).max(120),
  quantities: z.record(z.string().regex(/^\d{4}-\d{2}-\d{2}\/\d{1,2}$/u), amount.max(999999999)),
  grossYen: amount.nullable(), workedSeconds: amount.max(31 * 86400).nullable(),
});

export const monthInput = z.string().regex(/^[1-9]\d{3}-(?:0[1-9]|1[0-2])$/u);
export const termsInput = z.strictObject({
  staffId: id, contractId: id.nullable(), previous: id.nullable(), from: iso, until: iso.nullable(),
  reason: z.string().trim().max(300), policy, request: id, nextTerm: id.optional(),
}).refine(x => (!x.until || x.from < x.until) && (!x.previous || x.reason.length > 0)
  && (!x.nextTerm || !!(x.contractId && x.previous && x.until && x.previous !== x.nextTerm)));
export const period = z.strictObject({ staffId: id, contractId: id, periodStart: iso, periodEnd: iso });
export const adoptionInput = period.extend({
  stage: z.enum(['review', 'finalize', 'release']), statementId: id.nullable(), pin, request: id,
});
export const materialsInput = period.extend({ previous: id.nullable(), basis: pin, facts, request: id });
export const downloadInput = z.strictObject({ staffId: id, statementId: id, issue: z.boolean(), prior: id.nullable(), request: id });
export const outcome = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('recorded'), id }),
  z.strictObject({ status: z.literal('unchanged'), id }),
  z.strictObject({ status: z.literal('held'), reason: z.string() }),
]);

const term = z.strictObject({
  id, contractId: id, from: iso, until: iso.nullable(), effectiveUntil: iso.nullable(),
  reason: z.string().nullable(), policy, at, active: z.boolean(),
});
const filingWindow = {
  employment: z.int().positive(), previous: id.nullable(), from: iso.nullable(), until: iso.nullable(),
};
export const formerWindowInput = z.strictObject({ staffId: id, ...filingWindow, request: id })
  .refine(w => (!w.from && !w.until) || (w.from && w.until && w.from < w.until));
const former = z.strictObject({
  ...filingWindow,
  receipts: z.array(z.strictObject({
    receipt: id, purpose: z.enum(['disclosure', 'inquiry', 'correction']), day: iso.nullable(), filed: iso,
  })),
});
const knownTerms = z.strictObject({
  from: iso, until: iso, covered: z.boolean(), source: z.literal('internal'), closingDay: z.int().min(0).max(27).nullable(),
  unit: z.enum(['month', 'day', 'hour']).nullable(), baseYen: rate, premiumBasisYen: rate,
}).refine(t => t.from < t.until && (t.baseYen === null || t.unit === 'hour'));
const person = { staffId: id, name, groupName: z.string().nullable() };
export const settings = z.strictObject({
  enabled: z.boolean(),
  staff: z.array(z.strictObject({
    ...person, archived: z.boolean(), employerKnown: z.boolean(),
    from: iso.nullable(), until: iso.nullable(), terms: z.array(term), former: former.nullish(), known: z.array(knownTerms).nullish(),
  })),
});
const state = z.enum(['pending', 'candidate', 'reviewed', 'finalized', 'published', 'held']);
const summary = z.strictObject({
  ...person, canManage: z.boolean(), canOpenWork: z.boolean(),
  contractId: id.optional(), periodStart: iso.optional(), periodEnd: iso.optional(),
  contractStart: iso.nullish(), contractEnd: iso.nullish(),
  state, reason: z.string().nullable(), queue: z.string().nullish(), checkedAt: at.nullish(),
  statementId: id.nullish(), revision: z.int().positive().nullish(), confirmed: amount.nullish(),
  calculated: amount.nullish(), pin: pin.nullish(),
}).refine(row => row.contractStart == null && row.contractEnd == null
  || !!(row.contractStart && row.contractEnd && row.periodStart && row.periodEnd
    && row.periodStart <= row.contractStart && row.contractStart < row.contractEnd && row.contractEnd <= row.periodEnd));
export const register = z.strictObject({ enabled: z.boolean(), rows: z.array(summary) });

const history = z.strictObject({
  id, revision: z.int().positive(), recordId: id, at, publishedAt: at.nullable(),
  issueId: id.nullable(), issuedAt: at.nullable(), detail: statementDetail, difference: z.int().nullable(),
});
const material = z.strictObject({
  key: z.string(), label: z.string(), unit: z.enum(['km', 'shift', 'actual']), from: iso,
});
export const target = z.strictObject({
  state, reason: z.string().nullable(), history: z.array(history),
  detail: statementDetail.nullish(), actualStart: iso.nullish(), actualEnd: iso.nullish(),
  canManage: z.boolean().default(false), canPublish: z.boolean().default(false), canOpenWork: z.boolean().default(false),
  pin: pin.nullish(), basisPin: pin.nullish(), previousInput: id.nullish(),
  requests: z.array(material).nullish(), external: z.boolean().nullish(), facts: facts.nullish(),
  dependency: z.string().nullish(), checkDate: iso.nullish(),
});
export const statements = z.array(z.strictObject({
  office: z.string(), id, at, revision: z.int().positive(), detail: statementDetail,
  previous: z.boolean(), difference: z.int().nullable(),
}));

export type Policy = z.infer<typeof policy>;
export type PayrollTerm = z.infer<typeof term>;
export type KnownTerms = z.infer<typeof knownTerms>;
export type PayrollSettings = z.infer<typeof settings>;
export type Former = z.infer<typeof former>;
export type FormerWindowInput = z.infer<typeof formerWindowInput>;
export type TermsInput = z.infer<typeof termsInput>;
export type Period = z.infer<typeof period>;
export type Adoption = z.infer<typeof adoptionInput>;
export type Materials = z.infer<typeof materialsInput>;
export type Download = z.infer<typeof downloadInput>;
export type PayrollOutcome = z.infer<typeof outcome>;
export type PayrollRegister = z.infer<typeof register>;
export type Row = z.infer<typeof summary>;
export type Target = z.infer<typeof target>;
export type Revision = z.infer<typeof history>;
export type Statements = z.infer<typeof statements>;
