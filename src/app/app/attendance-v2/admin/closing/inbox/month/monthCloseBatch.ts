import 'server-only';

import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '../../../identity/additional/additionalIdentityWeb';
import { closeCasePorts } from '../../closeCasePorts';
import { closeProofSchema, confirmCloseCase, prepareCloseCase, type CloseCasePin, type CloseCaseView } from '../../closeCaseWeb';
import { closeInboxPath, readCloseInbox, readCloseInboxEntry, type AssignedClose, type CloseInboxPorts } from '../closeInbox';
import { closeInboxPorts } from '../closeInboxPorts';

const query = z.strictObject({ month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/) });
const limit = { status: 'limit' } as const;
const maxTickets = 30;
const maxPages = 10;

type Monthly = Extract<CloseCaseView, { days: unknown }>;
type Row = Pick<AssignedClose, 'workerLabel' | 'officeLabel' | 'expiresAt'> & {
  href: string;
  status: 'ready' | 'incomplete' | 'ambiguous' | 'held' | 'no-password';
  days?: Monthly['days'];
  confirmedWorkedSeconds?: number | null;
};
export type MonthBatchView = { month: string; rows: Row[] };
type Plan = { month: string; pins: (CloseCasePin | null)[] };
type Outcome = 'confirmed' | 'changed' | 'excluded' | 'unknown' | 'not-sent' | 'reauth-failed';
export type BatchReceipt = { rows: Outcome[]; inboxHref?: string };
type ReadbackState = 'finalized' | 'unchanged' | 'changed' | 'incomplete' | 'held' | 'unverified';
export type BatchReadback = {
  rows: (ReadbackState | null)[];
  preflightHref?: string;
  inboxHref?: string;
};

// A temporary switch away and back must not revive a batch. All page reads,
// case reads and writes use the same live browser/session check.
export function bindSession(expected?: string) {
  let active = true;
  const permitted = () => {
    if (!closeCasePorts.permitted() || !closeInboxPorts.permitted()) active = false;
    return active;
  };
  const workspace = async () => {
    if (!permitted()) return null;
    const value = workspaceSchema.safeParse(await closeCasePorts.workspace().catch(() => null));
    if (value.success && permitted()) {
      const pin = pinWorkspace(value.data);
      expected ??= pin;
      if (pin === expected) return value.data;
    }
    active = false;
    return null;
  };
  return {
    permitted,
    inbox: { ...closeInboxPorts, permitted, workspace },
    cases: { ...closeCasePorts, permitted, workspace },
  };
}

// #500 mixes months and non-work receipts. Never use a browser cursor or
// truncate the list: a duplicate name may be on another page.
export async function assignedMonth(month: string, ports: CloseInboxPorts, lane: AssignedClose['lane'] = 'month') {
  const entries: AssignedClose[] = [];
  const seen = new Set<string>();
  let cursor: { after?: string; lane?: AssignedClose['lane'] } = {};
  for (let n = 0; n < maxPages; n++) {
    const page = await readCloseInbox(ports, cursor);
    if (!page?.items.length) return null;
    for (const item of page.items) {
      const key = item.lane + item.caseId;
      if (seen.has(key)) return null;
      seen.add(key);
      if (item.lane === lane && item.target.slice(0, 7) === month) entries.push(item);
    }
    if (!page.next) return { status: 'complete' as const, entries };
    const last = page.items[page.items.length - 1];
    cursor = { after: last.caseId, lane: last.lane };
  }
  return limit;
}

function ambiguous(items: AssignedClose[], item: AssignedClose) {
  // #500 deliberately supplies no worker identifier. Names can exclude a
  // selection but can never authorize a case, even in different offices.
  const normalize = (s: string) => s.normalize('NFKC').replace(/\s/gu, '').toLowerCase();
  return items.some(other => other.caseId !== item.caseId &&
    normalize(other.workerLabel) === normalize(item.workerLabel));
}

function matchesEntry(view: Monthly, item: AssignedClose) {
  return view.periodStart === item.target && view.workerLabel === item.workerLabel &&
    view.officeLabel === item.officeLabel && view.expiresAt === item.expiresAt;
}

export async function prepareMonthCloseBatch(input: unknown) {
  const parsed = query.safeParse(input);
  if (!parsed.success) return null;
  const { month } = parsed.data;
  const session = bindSession();
  const first = await assignedMonth(month, session.inbox);
  if (!first || first.status === 'limit') return first;
  if (!first.entries.length) return null;
  if (first.entries.length > maxTickets) return limit;

  const rows: Row[] = [];
  const pins: Plan['pins'] = [];
  for (const item of first.entries) {
    const prepared = await prepareCloseCase('month', item.caseId, session.cases);
    if (!prepared) return null;
    const { view, pin } = prepared;
    const { workerLabel, officeLabel, expiresAt } = item;
    const base = { workerLabel, officeLabel, expiresAt, href: '/app/attendance-v2/admin/closing/approved-month/' + item.caseId };
    if ('days' in view) {
      if (!matchesEntry(view, item)) return null;
    } else if (view.status !== 'held') return null;
    const duplicate = ambiguous(first.entries, item);
    if (duplicate || !('days' in view)) {
      rows.push({ ...base, status: duplicate ? 'ambiguous' : 'held' });
      pins.push(null);
      continue;
    }
    const status = view.status === 'incomplete' ? 'incomplete' : view.canReauthenticateWithPassword ? 'ready' : 'no-password';
    rows.push({ ...base, status, days: view.days, confirmedWorkedSeconds: view.confirmedWorkedSeconds });
    pins.push(status === 'ready' ? pin : null);
  }

  const last = await assignedMonth(month, session.inbox);
  if (last?.status !== 'complete' || !session.permitted() ||
      JSON.stringify(last.entries) !== JSON.stringify(first.entries) ||
      rows.some(row => !(Date.parse(row.expiresAt) > Date.now()))) return null;
  return { status: 'ready' as const, view: { month, rows }, plan: { month, pins } };
}

// The assigned inbox intentionally drops sealed months. Only an independently
// authorized #221 read can report a current seal, never its author or request.
export async function readMonthCloseBatch(plan: Plan): Promise<BatchReadback | null> {
  const first = plan.pins.find(pin => pin !== null);
  if (!first || plan.pins.length > maxTickets || plan.pins.some(pin =>
    pin && (pin.lane !== 'month' || pin.expectedWorkspace !== first.expectedWorkspace))) return null;
  const session = bindSession(first.expectedWorkspace);
  const rows: BatchReadback['rows'] = [];
  const open: { index: number; pin: CloseCasePin; view: Monthly; unchanged: boolean }[] = [];
  for (const [index, pin] of plan.pins.entries()) {
    if (!pin) {
      rows.push(null);
      continue;
    }
    const current = await prepareCloseCase('month', pin.caseId, session.cases);
    if (!session.permitted()) return null;
    if (current?.view.status === 'finalized') rows.push('finalized');
    else if (current?.view.status === 'held') rows.push('held');
    else {
      rows.push('unverified');
      if (current && 'days' in current.view) {
        open.push({ index, pin, view: current.view, unchanged: current.pin.expectedTicket === pin.expectedTicket });
      }
    }
  }

  // A ticket can also be missing because its assignment expired, it was
  // revoked, or the month was reopened. Never infer "open" from #221 alone.
  const roster = await assignedMonth(plan.month, session.inbox);
  if (!await session.inbox.workspace() || !session.permitted()) return null;
  if (roster?.status !== 'complete' || roster.entries.some(item => Date.parse(item.expiresAt) <= Date.now())) {
    return { rows };
  }
  for (const { index, pin, view, unchanged } of open) {
    const entry = roster.entries.find(item => item.caseId === pin.caseId);
    if (!entry || !matchesEntry(view, entry)) continue;
    if (ambiguous(roster.entries, entry) || !view.canReauthenticateWithPassword) rows[index] = 'held';
    else if (view.status === 'incomplete') rows[index] = 'incomplete';
    else rows[index] = unchanged ? 'unchanged' : 'changed';
  }
  const canInspect = roster.entries.length <= maxTickets && rows.some(row => row === 'unchanged' || row === 'changed');
  return {
    rows, inboxHref: closeInboxPath,
    ...(canInspect && { preflightHref: closeInboxPath + '/month?month=' + plan.month }),
  };
}

export async function confirmMonthCloseBatch(plan: Plan, form: FormData): Promise<BatchReceipt> {
  const rows: Outcome[] = plan.pins.map(pin => pin ? 'not-sent' : 'excluded');
  const first = plan.pins.find(pin => pin !== null);
  if (!first || plan.pins.length > maxTickets || !(form instanceof FormData) ||
      [...form.keys()].length !== 3 || form.get('consent') !== 'all-ready' ||
      form.get('intent') !== 'confirm-assigned-month') return { rows };
  const password = form.get('password');
  if (typeof password !== 'string' || !password || password.length > 1024) return { rows };
  const session = bindSession(first.expectedWorkspace);
  const admitted = await assignedMonth(plan.month, session.inbox);
  if (admitted?.status !== 'complete') return { rows };

  // These parameters go only to the existing single-ticket operation.
  // Never place the password, proof, ticket pin or worker in the receipt.
  const single = new FormData();
  single.set('intent', 'confirm-fixed-close-case');
  single.set('password', password);
  for (const [i, pin] of plan.pins.entries()) {
    if (!session.permitted()) break;
    if (!pin) continue;
    const entry = admitted.entries.find(item => item.caseId === pin.caseId);
    if (!entry || pin.lane !== 'month' || ambiguous(admitted.entries, entry)) {
      rows[i] = 'changed';
      continue;
    }
    let reauthFailed = false;
    let incompleteList = false;
    let dispatched = false;
    const result = await confirmCloseCase(pin, 'idle', single, {
      ...session.cases,
      async proof(secret, scope) {
        reauthFailed = true;
        const proof = await session.cases.proof(secret, scope);
        reauthFailed = !closeProofSchema.safeParse(proof).success;
        return proof;
      },
      async confirm(lane, scope) {
        // A newly issued namesake or a reopened month is no longer eligible
        // for this initial batch. #221 still checks the exact head, grants,
        // candidate, one-use proof and day manifest atomically at write time.
        const active = await assignedMonth(plan.month, session.inbox);
        if (active?.status !== 'complete') {
          incompleteList = true;
          return false;
        }
        const current = active.entries.find(item => item.caseId === pin.caseId);
        if (!current || JSON.stringify(current) !== JSON.stringify(entry) ||
            ambiguous(active.entries, current) || !session.permitted()) return false;
        dispatched = true;
        return session.cases.confirm(lane, scope);
      },
    });
    if (result === 'unknown') {
      if (dispatched) rows[i] = 'unknown';
      break;
    }
    if (reauthFailed) {
      rows[i] = 'reauth-failed';
      break;
    }
    if (result === 'confirmed') rows[i] = 'confirmed';
    else if (incompleteList || !session.permitted()) break;
    else rows[i] = 'changed';
  }
  const back = session.permitted() ? await readCloseInboxEntry(session.inbox) : null;
  return back && session.permitted() ? { rows, inboxHref: closeInboxPath } : { rows };
}
