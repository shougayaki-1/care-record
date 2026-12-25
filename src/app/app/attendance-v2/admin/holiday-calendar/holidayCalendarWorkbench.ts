import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  calendarAdjustment, calendarDate, calendarDay, calendarHead, calendarInput, calendarInstant, calendarRange, calendarVersion, rangeDays,
  type CalendarRange,
} from '@/features/attendance-v2/holidays/holidayCalendarContract';

export const HOLIDAY_CALENDAR_WORKBENCH = '/app/attendance-v2/admin/holiday-calendar';
const uuid = z.uuid();
const digest = z.string().length(64).regex(/^[0-9a-f]{64}$/u);
const workspaceSchema = z.strictObject({ actorId: uuid, organizationId: uuid, sessionId: uuid });
const label = z.string().min(1).max(120).refine(x => x === x.trim() && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(x));
const scheduleVersionPin = z.strictObject({ day: calendarDate, version: calendarVersion });
const fields = {
  grantVersion: calendarVersion, workerLabel: label, officeLabel: label, current: z.array(calendarHead).max(366),
  ruleStatus: z.enum(['held', 'resolved']), ruleVersion: calendarVersion.nullable(), calendarStatus: z.enum(['held','current']),
  scheduleStatus: z.enum(['held','current']), scheduleVersions: z.array(scheduleVersionPin).max(366),
};
const card = z.discriminatedUnion('action', [
  z.strictObject({ ...fields, action: z.literal('none') }),
  z.strictObject({ ...fields, action: z.literal('propose'), headPin: digest, schedulePin: digest.nullable() }),
  z.strictObject({ ...fields, action: z.literal('confirm'), proposalId: uuid, reviewId: uuid,
    proposedAt: calendarInstant, expiresAt: calendarInstant, reason: z.string().min(1).max(500),
    days: z.array(calendarDay).max(366), adjustments: z.array(calendarAdjustment).max(183), approvedSchedulePins: z.array(scheduleVersionPin).max(366), canReauthenticateWithPassword: z.boolean() }),
]).refine(c => c.ruleStatus === 'held'
  ? c.ruleVersion === null && c.action === 'none' && c.calendarStatus === 'held'
  : c.ruleVersion !== null && (c.calendarStatus !== 'current' || c.current.every(h => h.version !== null))
    && (c.action !== 'confirm' || c.proposalId !== c.reviewId && Date.parse(c.proposedAt) < Date.parse(c.expiresAt)));
const workbench = z.strictObject({ from: calendarDate, until: calendarDate, cards: z.array(card).max(64) })
  .superRefine((data, ctx) => {
    const range = { from: data.from, until: data.until }, expected = rangeDays(range);
    const valid = expected.length > 0 && expected.length * data.cards.length <= 4000
      && new Set(data.cards.map(c => c.grantVersion)).size === data.cards.length
      && data.cards.every(c => c.current.length === expected.length && c.current.every((x, i) => x.day === expected[i])
        && (c.scheduleStatus === 'held' ? c.scheduleVersions.length === 0
          : c.scheduleVersions.length === expected.length && c.scheduleVersions.every((x,i) => x.day === expected[i]))
        && (c.action !== 'propose' || (c.schedulePin !== null) === (c.scheduleStatus === 'current'))
        && (c.action !== 'confirm' || (
          calendarInput.safeParse({ range, days: c.days, adjustments: c.adjustments, reason: c.reason }).success
          && c.approvedSchedulePins.length === c.days.filter(d => d.basis === 'shift_designation').length
          && c.days.filter(d => d.basis === 'shift_designation').every((d,i) => c.approvedSchedulePins[i]?.day === d.day
            && c.scheduleVersions.some(v => v.day === d.day && v.version === c.approvedSchedulePins[i].version))
        )));
    if (!valid) ctx.addIssue({ code: 'custom', message: 'calendar response mismatch' });
  });

type Workspace = z.output<typeof workspaceSchema>;
type Card = z.output<typeof card>;
type Scope = CalendarRange & { organizationId: string };
type Input = z.output<typeof calendarInput>;
export type HolidayCalendarPorts = Readonly<{
  permitted: () => boolean;
  workspace: () => Promise<unknown>;
  admission: (org: string) => Promise<unknown>;
  read: (scope: Scope) => Promise<unknown>;
  propose: (scope: Scope & { grantVersion: number; headPin: string; schedulePin?: string; input: Input }) => Promise<unknown>;
  proof: (password: string, scope: { organizationId: string; decisionId: string; reviewId: string }) => Promise<unknown>;
  confirm: (scope: Scope & { grantVersion: number; proposalId: string; reviewId: string; proof: string }) => Promise<unknown>;
}>;
export type HolidayCalendarOutcome = 'idle' | 'proposed' | 'confirmed' | 'invalid' | 'held' | 'unknown';
export type HolidayCalendarPin = Readonly<{ range: CalendarRange; workspacePin: string; cardPin: string; schedulePin?: string|null }>;
// A fixed/rule-only action is not invalidated just because a separate
// roster source changed. Shift designation additionally binds the exact
// original declared roster receipt below.
function actionPin(c: Card) {
  const base = { grantVersion: c.grantVersion, workerLabel: c.workerLabel, officeLabel: c.officeLabel, current: c.current,
    ruleStatus: c.ruleStatus, ruleVersion: c.ruleVersion, calendarStatus: c.calendarStatus, action: c.action };
  if (c.action === 'propose') return hash({ ...base, headPin: c.headPin });
  if (c.action === 'confirm') return hash({ ...base, proposalId: c.proposalId, reviewId: c.reviewId,
    proposedAt: c.proposedAt, expiresAt: c.expiresAt, days: c.days, adjustments: c.adjustments,
    approvedSchedulePins: c.approvedSchedulePins, reason: c.reason, canReauthenticateWithPassword: c.canReauthenticateWithPassword });
  return hash(base);
}

function hash(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex');
}
function workspaceHash(w: Workspace) { return hash([w.organizationId, w.actorId, w.sessionId]); }
async function active(ports: HolidayCalendarPorts) {
  if (!ports.permitted()) return null;
  const w = workspaceSchema.safeParse(await ports.workspace());
  return ports.permitted() && w.success ? w.data : null;
}
async function sameWorkspace(ports: HolidayCalendarPorts, expected: string) {
  const w = await active(ports);
  return Boolean(w && workspaceHash(w) === expected);
}
async function admitted(ports: HolidayCalendarPorts, w: Workspace, beforeFinal?: () => Promise<unknown>) {
  const a = calendarRange.safeParse(await ports.admission(w.organizationId));
  if (!a.success || !await sameWorkspace(ports, workspaceHash(w))) return null;
  if (beforeFinal) {
    await beforeFinal();
    if (!await sameWorkspace(ports, workspaceHash(w))) return null;
  }
  const b = calendarRange.safeParse(await ports.admission(w.organizationId));
  return b.success && hash(a.data) === hash(b.data) && await sameWorkspace(ports, workspaceHash(w)) ? b.data : null;
}
export async function readHolidayCalendarEntry(ports: HolidayCalendarPorts, beforeFinal?: () => Promise<unknown>) {
  try {
    const w = await active(ports);
    if (!w) return null;
    const range = await admitted(ports, w, beforeFinal);
    return range ? { ...range, workspace: w } : null;
  } catch { return null; }
}
async function pinnedRange(ports: HolidayCalendarPorts, raw?: unknown, expected?: string) {
  const w = await active(ports);
  if (!w) return null;
  const workspacePin = workspaceHash(w);
  if (expected !== undefined && expected !== workspacePin) return null;
  const range = raw === undefined ? await admitted(ports, w) : calendarRange.safeParse(raw).data;
  if (!range || !ports.permitted()) return null;
  const scope = { organizationId: w.organizationId, ...range };
  const a = workbench.safeParse(await ports.read(scope));
  if (!a.success || a.data.from !== range.from || a.data.until !== range.until || !await sameWorkspace(ports, workspacePin)) return null;
  const b = workbench.safeParse(await ports.read(scope));
  if (!b.success || hash(a.data) !== hash(b.data) || !await sameWorkspace(ports, workspacePin)) return null;
  // The render action is suppressed if its review window expired during
  // the final workspace read; do not expose a stale candidate or form.
  const cards: Card[] = b.data.cards.map(c => c.action === 'confirm' && Date.parse(c.expiresAt) <= Date.now()
    ? { grantVersion: c.grantVersion, workerLabel: c.workerLabel, officeLabel: c.officeLabel, current: c.current,
      ruleStatus: c.ruleStatus, ruleVersion: c.ruleVersion, calendarStatus: c.calendarStatus, scheduleStatus: c.scheduleStatus, scheduleVersions: c.scheduleVersions, action: 'none' } : c);
  return { scope, workspacePin, cards, range };
}

function projectCard(c: Card) {
  return {
    workerLabel: c.workerLabel, officeLabel: c.officeLabel, action: c.action, current: c.current,
    ruleStatus: c.ruleStatus, ruleVersion: c.ruleVersion, calendarStatus: c.calendarStatus, scheduleStatus: c.scheduleStatus, scheduleVersions: c.scheduleVersions,
    ...(c.action === 'confirm' ? { days: c.days, adjustments: c.adjustments, approvedSchedulePins: c.approvedSchedulePins, reason: c.reason,
      proposedAt: c.proposedAt, expiresAt: c.expiresAt, canReauthenticateWithPassword: c.canReauthenticateWithPassword } : {}),
  };
}
export type HolidayCalendarCardView = ReturnType<typeof projectCard>;
export async function readHolidayCalendarWorkbench(ports: HolidayCalendarPorts, raw?: unknown) {
  try {
    const p = await pinnedRange(ports, raw);
    if (!p) return null;
    return { range: p.range, entries: p.cards.map(c => ({
      view: projectCard(c),
      pin: c.action === 'none' ? null : { range: p.range, workspacePin: p.workspacePin, cardPin: actionPin(c),
        ...(c.action === 'propose' ? { schedulePin: c.schedulePin } : {}) },
    })) };
  } catch { return null; }
}

function oneString(form: FormData, name: string, max: number) {
  const values = form.getAll(name);
  return values.length === 1 && typeof values[0] === 'string' && values[0].length <= max ? values[0] : null;
}
export async function sendHolidayCalendarAction(ports: HolidayCalendarPorts, pin: HolidayCalendarPin,
  prior: HolidayCalendarOutcome, form: FormData): Promise<HolidayCalendarOutcome> {
  if (prior !== 'idle' || !ports.permitted()) return prior === 'idle' ? 'held' : prior;
  const intent = oneString(form, 'intent', 10);
  if (intent !== 'propose' && intent !== 'confirm') return 'invalid';
  const password = oneString(form, 'password', 1024);
  const payload = oneString(form, 'payload', 500_000);
  let dispatched = false;
  try {
    const p = await pinnedRange(ports, pin.range, pin.workspacePin);
    const c = p?.cards.find(x => actionPin(x) === pin.cardPin);
    if (!p || !c || c.action !== intent || !ports.permitted()) return 'held';
    let response: unknown;
    if (c.action === 'propose') {
      if (payload === null || form.has('password')) return 'invalid';
      let unparsed: unknown;
      try { unparsed = JSON.parse(payload); } catch { return 'invalid'; }
      const input = calendarInput.safeParse(unparsed);
      if (!input.success || hash(input.data.range) !== hash(p.range)) return 'invalid';
      const needsSchedule = input.data.days.some(d => d.basis === 'shift_designation');
      if (needsSchedule && (!c.schedulePin || c.scheduleStatus !== 'current' || c.schedulePin !== pin.schedulePin)) return 'held';
      dispatched = true;
      response = await ports.propose({ ...p.scope, grantVersion: c.grantVersion, headPin: c.headPin,
        ...(needsSchedule && c.schedulePin ? { schedulePin: c.schedulePin } : {}), input: input.data });
    } else {
      if (!password || form.has('payload') || !c.canReauthenticateWithPassword || Date.parse(c.expiresAt) <= Date.now()) return 'held';
      const proof = z.string().length(43).regex(/^[A-Za-z0-9_-]{43}$/u).safeParse(await ports.proof(password,
        { organizationId: p.scope.organizationId, decisionId: c.proposalId, reviewId: c.reviewId }));
      if (!proof.success || !ports.permitted()) return 'held';
      const fresh = await pinnedRange(ports, pin.range, pin.workspacePin);
      const live = fresh?.cards.find(x => actionPin(x) === pin.cardPin);
      if (!fresh || live?.action !== 'confirm' || !live.canReauthenticateWithPassword || Date.parse(live.expiresAt) <= Date.now()
        || !ports.permitted()) return 'held';
      dispatched = true;
      response = await ports.confirm({ ...fresh.scope, grantVersion: live.grantVersion, proposalId: live.proposalId,
        reviewId: live.reviewId, proof: proof.data });
    }
    if (!await sameWorkspace(ports, pin.workspacePin)) return 'unknown';
    if (response === 'held') return 'held';
    if (intent === 'propose' && response === 'proposed') return 'proposed';
    if (intent === 'confirm' && response === 'confirmed') return 'confirmed';
    return 'unknown';
  } catch { return dispatched ? 'unknown' : 'held'; }
}
