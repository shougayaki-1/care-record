import 'server-only';

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { officeGrantCase, officeGrantEffectReply, officeGrantReviewReply } from '@/features/attendance-v2/office-settings-authority/officeGrantContract';

type Ready = Extract<z.output<typeof officeGrantReviewReply>, { status: 'ready' }>;
type Workspace = Readonly<{ actorId: string; organizationId: string; sessionId: string }>;
type Case = Readonly<{ organizationId: string; caseId: string }>;
type Confirmation = Readonly<Case & { reviewId: string; password: string }>;
type ReadPorts = Readonly<{
  permitted: () => boolean;
  readWorkspace: () => Promise<Workspace | null>;
  readCase: (input: Case) => Promise<unknown>;
}>;
type FormPorts = ReadPorts & Readonly<{
  confirmReview: (input: Confirmation) => Promise<unknown>;
  applyGrant: (input: Confirmation) => Promise<unknown>;
}>;
type Pin = Readonly<Case & { workspace: string; ticket: Ready }>;
export type OfficeGrantCaseView = Readonly<Omit<Ready, 'status' | 'caseId' | 'reviewId'>>;
export type OfficeGrantCaseOutcome = 'review' | 'confirmed' | 'applied' | 'denied' | 'held' | 'unknown';

const denied = { state: 'denied' } as const;
const held = { state: 'held' } as const;
type PageCase = Readonly<typeof denied | typeof held |
  { state: 'ready'; pin: Pin; view: OfficeGrantCaseView }>;

function workspacePin(workspace: Workspace | null) {
  // The encrypted Server Action closure doesn't need the raw auth session ID.
  return workspace?.sessionId
    ? createHash('sha256').update(JSON.stringify([workspace.actorId, workspace.organizationId, workspace.sessionId])).digest('hex')
    : null;
}

export async function readOfficeGrantCase(caseId: unknown, ports: ReadPorts, expected?: Pin): Promise<PageCase> {
  try {
    if (!ports.permitted() || !z.uuid().safeParse(caseId).success) return denied;
    const workspace = await ports.readWorkspace();
    const currentPin = workspacePin(workspace);
    const scope = officeGrantCase.safeParse({ organizationId: workspace?.organizationId, caseId });
    if (!scope.success || !currentPin || !ports.permitted() ||
        (expected && (expected.workspace !== currentPin || expected.organizationId !== scope.data.organizationId ||
          expected.caseId !== scope.data.caseId))) return denied;

    const result = officeGrantReviewReply.safeParse(await ports.readCase(scope.data));
    if (!ports.permitted() || !result.success || result.data.status === 'denied') return denied;
    if (workspacePin(await ports.readWorkspace()) !== currentPin || !ports.permitted()) return denied;
    const ticket = result.data;
    if (ticket.status === 'held') return held;
    if (ticket.caseId !== scope.data.caseId) return denied;
    if (!Number.isFinite(Date.parse(ticket.expiresAt)) || Date.parse(ticket.expiresAt) <= Date.now()) return held;
    const { officeId, action, permission, stage, recipientLabel, scopeFrom, scopeUntil,
      validFrom, validUntil, expiresAt, canReauthenticateWithPassword } = ticket;
    return {
      state: 'ready',
      pin: { ...scope.data, workspace: currentPin, ticket },
      view: { officeId, action, permission, stage, recipientLabel, scopeFrom, scopeUntil,
        validFrom, validUntil, expiresAt, canReauthenticateWithPassword },
    };
  } catch {
    return denied;
  }
}

export async function confirmOfficeGrantCase(pin: Pin, previous: OfficeGrantCaseOutcome, form: FormData, ports: FormPorts):
  Promise<Exclude<OfficeGrantCaseOutcome, 'review'>> {
  if (previous !== 'review' || !ports.permitted() ||
      form.getAll('intent').length !== 1 || form.get('intent') !== 'confirm-office-grant-case' ||
      form.getAll('password').length !== 1) return 'denied';
  const password = z.string().min(1).max(1024).safeParse(form.get('password'));
  if (!password.success) return 'denied';

  let dispatched = false;
  try {
    const fresh = await readOfficeGrantCase(pin.caseId, ports, pin);
    if (!ports.permitted() || fresh.state === 'denied') return 'denied';
    if (fresh.state !== 'ready') return 'held';
    // The same strict DTO is decoded in a fixed field order, including stage/effect.
    if (JSON.stringify(fresh.pin.ticket) !== JSON.stringify(pin.ticket) ||
        !fresh.view.canReauthenticateWithPassword) return 'held';

    const execute = pin.ticket.stage === 'review' ? ports.confirmReview : ports.applyGrant;
    // Only the existing action can issue a proof. Nothing from the browser
    // selects the organization, operation, stage or recipient.
    dispatched = true;
    const result = officeGrantEffectReply.safeParse(await execute({
      organizationId: pin.organizationId, caseId: pin.caseId, reviewId: pin.ticket.reviewId, password: password.data,
    }));
    if (!ports.permitted() || workspacePin(await ports.readWorkspace()) !== pin.workspace ||
        !ports.permitted() || !result.success) return 'unknown';
    if ((pin.ticket.stage === 'review' && result.data.status === 'applied') ||
        (pin.ticket.stage === 'apply' && result.data.status === 'confirmed')) return 'unknown';
    return result.data.status;
  } catch {
    return dispatched ? 'unknown' : 'denied';
  }
}
