import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { computeGrossPayDraft, type GrossPayComponentInput } from './grossPayComponents';

type Ref = { ref: string; version: string };
type Scope = { employer: string; worker: string; payrollContract: string; period: string; closeRevision: string };
type Evidence = { line: GrossPayComponentInput; approval: Ref; units: readonly Ref[] };
type Admission = { scope: Scope; readOwn: boolean; publishPay: boolean; session: string; grant: string; source: Ref;
  required: readonly Evidence[] };
type Read = { scope: Scope; sources: readonly Ref[]; complete: boolean; lines: readonly Evidence[] };
type Provider = { current(): Promise<Admission | null>; load(scope: Scope): Promise<Read | null> };
const hidden = { status: 'unavailable' } as const;
const valid = (v: Ref) => !!v.ref.trim() && !!v.version.trim();

// The server resolves the current self publication and the full approved manifest
// independently. Source references, contract and actor IDs stay server-side.
export async function readOwnGrossComparison(provider: Provider) {
  try {
    const a = structuredClone(await provider.current());
    if (!a || a.readOwn !== true || a.publishPay !== true || !a.session.trim() || !a.grant.trim()
      || !['employer','worker','payrollContract','period','closeRevision'].every(k => Object.hasOwn(a.scope, k))
      || !valid(a.source) || !Object.values(a.scope).every(x => x.trim()) || !a.required.length) return hidden;
    const data = structuredClone(await provider.load({ ...a.scope }));
    if (!data || data.complete !== true || !isDeepStrictEqual(a.scope, data.scope)
      || !isDeepStrictEqual(data.sources, [a.source]) || data.lines.length !== a.required.length) return hidden;
    const approvals = new Map(a.required.map(r => [r.line.id, r]));
    if (approvals.size !== a.required.length) return hidden;
    const counted = new Set<string>();
    for (const { line, approval, units } of data.lines) {
      if (!valid(approval) || !isDeepStrictEqual({ line, approval, units }, approvals.get(line.id))) return hidden;
      const q = line.kind === 'calculated' ? line.quantity : null;
      if (q && (q.unit === 'visit' || q.unit === 'shift')) {
        if (q.value !== units.length) return hidden;
        for (const item of units) {
          const key = JSON.stringify([q.unit, item.ref]);
          if (!valid(item) || counted.has(key)) return hidden;
          counted.add(key);
        }
      } else if (units.length) return hidden;
    }
    const draft = computeGrossPayDraft({ snapshotVersion: a.scope.closeRevision,
      lines: data.lines.map(v => v.line), rounding: 'none' });
    if (draft.status !== 'draft' || !isDeepStrictEqual(a, await provider.current())) return hidden;
    return { status: 'comparison-only', exactTotalYen: draft.exactTotalYen,
      lines: draft.lines.map(line => ({ component: line.component, amount: line.exactYen,
        quantity: line.kind === 'calculated' ? { unit: line.quantity.unit, value: line.quantity.value } : null,
        rateYen: line.kind === 'calculated' ? line.rate.yen : null })) } as const;
  } catch {
    return hidden;
  }
}
