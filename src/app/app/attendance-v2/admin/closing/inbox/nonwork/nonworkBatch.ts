import 'server-only';
import { z } from 'zod';
import { confirmCloseCase, prepareCloseCase, type CloseCasePin } from '../../closeCaseWeb';
import { assignedMonth, bindSession } from '../month/monthCloseBatch';
import type { AssignedClose } from '../closeInbox';

type Plan = { month: string; pins: (CloseCasePin | null)[] };
type Status = 'confirmed' | 'unknown' | 'held' | 'unsent';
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
      !ambiguous(item, first.entries) && pins.filter(Boolean).length < 30;
    pins.push(ready ? ticket.pin : null);
    rows.push({ day: item.target, worker: item.workerLabel, office: item.officeLabel,
      label: ready ? (view.kind === 'confirmed-holiday' ? '休日・非勤務' : '非勤務') : '個別確認' });
  }
  const last = await assignedMonth(month, session.inbox, 'nonwork');
  if (last?.status !== 'complete' || !session.permitted() ||
      JSON.stringify(last.entries) !== JSON.stringify(first.entries) ||
      last.entries.some(v => Date.parse(v.expiresAt) <= Date.now())) return null;
  return { plan: { pins, month }, rows };
}

// The plan is bound in a Server Action. No client-supplied day, case or proof.
export async function confirmNonwork(plan: Plan, form: FormData): Promise<Status[]> {
  const results: Status[] = plan.pins.map(pin => pin ? 'unsent' : 'held');
  const first = plan.pins.find(pin => pin !== null);
  const password = form.get('password');
  if (!first || typeof password !== 'string' || !password || password.length > 1024 ||
      [...form.keys()].length !== 2 || form.get('consent') !== 'nonwork' ||
      plan.pins.filter(Boolean).length > 30) return results;
  const session = bindSession(first.expectedWorkspace);
  const single = new FormData();
  single.set('password', password);
  single.set('intent', 'confirm-fixed-close-case');
  for (const [index, pin] of plan.pins.entries()) {
    if (!pin) continue;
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
        return item && !ambiguous(item, list.entries) ? session.cases.confirm(lane, scope) : false;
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
