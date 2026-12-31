import 'server-only';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { confirmCloseCase, prepareCloseCase, type CloseCasePin } from '../../closeCaseWeb';
import { assignedMonth, bindSession } from '../month/monthCloseBatch';
import type { AssignedClose } from '../closeInbox';

import { selectedNonworkRows, type NonworkReadback, type NonworkStatus } from './nonworkSelection';

type Plan = { month: string; pins: (CloseCasePin | null)[]; entryPins: string[] };
const entryPin = (entry: AssignedClose) => createHash('sha256').update(JSON.stringify(entry)).digest('hex');
const query = z.strictObject({ month: z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/) });
const normalize = (name: string) => name.normalize('NFKC').replace(/\s/gu, '').toLowerCase();
const ambiguous = (entry: AssignedClose, items: AssignedClose[]) => items.some(other =>
  other.caseId !== entry.caseId && other.target === entry.target &&
  normalize(other.workerLabel) === normalize(entry.workerLabel));

export async function prepareNonwork(input: unknown) {
  const key = query.safeParse(input);
  if (!key.success) return null;
  const { month } = key.data;
  const session = bindSession();
  const first = await assignedMonth(month, session.inbox, 'nonwork');
  if (first?.status !== 'complete' || !first.entries.length) return null;
  const pins: Plan['pins'] = [];
  const rows = [];
  for (const item of first.entries) {
    const ticket = await prepareCloseCase('nonwork', item.caseId, session.cases);
    if (!session.permitted()) return null;
    const view = ticket?.view;
    const ready = ticket && view && 'workDate' in view && view.workDate === item.target &&
      view.officeLabel === item.officeLabel && view.workerLabel === item.workerLabel &&
      view.expiresAt === item.expiresAt && view.canReauthenticateWithPassword &&
      !ambiguous(item, first.entries);
    pins.push(ready ? ticket.pin : null);
    rows.push({ day: item.target, worker: item.workerLabel, office: item.officeLabel,
      label: ready ? (view.kind === 'confirmed-holiday' ? '休日・非勤務' : '非勤務') : '個別確認' });
  }
  const last = await assignedMonth(month, session.inbox, 'nonwork');
  if (last?.status !== 'complete' || !session.permitted() ||
      JSON.stringify(last.entries) !== JSON.stringify(first.entries) ||
      last.entries.some(v => Date.parse(v.expiresAt) <= Date.now())) return null;
  return { plan: { pins, month, entryPins: first.entries.map(entryPin) }, rows };
}

// The plan is bound in a Server Action. Only explicit row selections from
// that preview are accepted. The selected row number grants no authority.
export async function confirmNonwork(plan: Plan, form: FormData): Promise<NonworkStatus[]> {
  const eligible = plan.pins.map(Boolean);
  const selected = selectedNonworkRows(form, eligible);
  const results: NonworkStatus[] = eligible.map((ready, i) => ready ? selected?.has(i) ? 'unsent' : 'not-selected' : 'held');
  const first = plan.pins.find(pin => pin !== null);
  const password = form.get('password');
  if (!first || !selected || typeof password !== 'string' || !password || password.length > 1024 ||
      form.getAll('password').length !== 1 || form.getAll('consent').length !== 1 ||
      [...form.keys()].some(key => key !== 'selected' && key !== 'password' && key !== 'consent') ||
      form.get('consent') !== 'nonwork') return results;
  const session = bindSession(first.expectedWorkspace);
  const single = new FormData();
  single.set('password', password);
  single.set('intent', 'confirm-fixed-close-case');
  for (const [index, pin] of plan.pins.entries()) {
    if (!pin || !selected.has(index)) continue;
    if (pin.lane !== 'nonwork' || pin.expectedWorkspace !== first.expectedWorkspace || !session.permitted()) break;
    let proofFailed = false;
    const status = await confirmCloseCase(pin, 'idle', single, {
      ...session.cases,
      async proof(secret, scope) {
        proofFailed = true;
        const proof = await session.cases.proof(secret, scope);
        proofFailed = !proof;
        return proof;
      },
      async confirm(lane, scope) {
        const list = await assignedMonth(plan.month, session.inbox, 'nonwork');
        if (list?.status !== 'complete' || !session.permitted()) return false;
        const item = list.entries.find(v => v.caseId === pin.caseId);
        return item && entryPin(item) === plan.entryPins[index] && !ambiguous(item, list.entries)
          ? session.cases.confirm(lane, scope) : false;
      },
    });
    if (status === 'unknown') { results[index] = 'unknown'; break; }
    if (proofFailed || !session.permitted()) break;
    if (status !== 'confirmed') { results[index] = 'held'; continue; }
    const current = await prepareCloseCase('nonwork', pin.caseId, session.cases);
    if (current?.view.status !== 'confirmed') { results[index] = 'unknown'; break; }
    results[index] = 'confirmed';
  }
  return results;
}

// Read-only reconciliation of selected rows, including those that disappeared
// from the assigned inbox because a confirmation was recorded. A current
// confirmation is a state observation, not proof of this particular command.
export async function readSelectedNonwork(plan: Plan, form: FormData): Promise<NonworkReadback[] | null> {
  const selected = selectedNonworkRows(form, plan.pins.map(Boolean));
  const first = plan.pins.find(pin => pin !== null);
  if (!first || !selected || [...form.keys()].some(key => key !== 'selected')) return null;
  const session = bindSession(first.expectedWorkspace);
  const current: NonworkReadback[] = plan.pins.map(() => null);
  for (const index of selected) {
    const pin = plan.pins[index];
    if (!pin || pin.lane !== 'nonwork' || pin.expectedWorkspace !== first.expectedWorkspace || !session.permitted()) return null;
    const latest = await prepareCloseCase('nonwork', pin.caseId, session.cases);
    if (!session.permitted()) return null;
    if (!latest) current[index] = 'unverified';
    else if (latest.view.status === 'confirmed') current[index] = 'confirmed';
    else if ('workDate' in latest.view) current[index] = latest.pin.expectedTicket === pin.expectedTicket ? 'unchanged' : 'changed';
    else current[index] = 'unverified';
  }
  return current;
}
