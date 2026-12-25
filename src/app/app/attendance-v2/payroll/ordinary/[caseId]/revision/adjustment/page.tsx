import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { OrdinaryAdjustmentWorkspace, type AdjustmentActions } from './OrdinaryAdjustmentWorkspace';
import { ordinaryAdjustment, permittedOrdinaryAdjustment } from './ordinaryAdjustmentPorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function OrdinaryAdjustmentPage({ params }: Readonly<{ params: Promise<{ caseId: string }> }>) {
  if (!permittedOrdinaryAdjustment()) notFound();
  const { caseId } = await params;
  const state = await ordinaryAdjustment.read(caseId);
  if (state.view.status === 'denied' || !permittedOrdinaryAdjustment()) notFound();
  const pin = 'pin' in state ? state.pin : null;
  if (!pin) return <OrdinaryAdjustmentWorkspace view={state.view} />;
  const request = { approve: randomUUID(), issue: randomUUID(), retrieve: randomUUID() };
  const act: AdjustmentActions = async (operation, form) => {
    'use server';
    if (operation !== 'approve' && operation !== 'issue' && operation !== 'retrieve') return { status: 'denied' };
    return ordinaryAdjustment.dispatch(pin, operation, request[operation], form);
  };
  return <OrdinaryAdjustmentWorkspace view={state.view} action={act} />;
}
