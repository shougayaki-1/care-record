import 'server-only';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { issueAttendanceV2OrdinaryPayrollSetupDecisionReauth } from '@/utils/supabase/reauth';
import { sanitizeDbError } from '@/utils/errors';
import { verificationWorkspace } from '@/features/attendance-v2/ordinary-payroll-candidate/payrollVerificationInbox';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { statementsEnabled } from '../statementPorts';

export const statementSetupPath = '/app/attendance-v2/admin/ordinary-payroll-candidate/settings';
const label = z.string().min(1).max(120).regex(/^[^\p{Cc}\p{Cf}\p{Cs}]+$/u);
const rate = z.number().int().positive().max(1000000);
const item = z.strictObject({
  id:z.uuid(),reviewId:z.uuid(),mode:z.number().int().positive(),accepted:z.boolean(),
  start:z.iso.date(),end:z.iso.date(),worker:label,office:label,actors:z.array(label).length(5),
  leave:z.enum(['included-monthly','item','hold']), leaveRate:rate.nullable(),
  calculation:z.enum(['ordinary','multirate']),basis:rate.nullable(),rates:z.array(z.number().int().min(0).max(10000000)).length(4).nullable(),
  rounding:z.enum(['none','confirmed-final-yen-ceiling']),disclosure:z.boolean(),
  expiresAt:z.iso.datetime({offset:true}),canReauthenticateWithPassword:z.boolean(),pin:z.string().regex(/^[a-f0-9]{64}$/u),
}).refine(x => x.id !== x.reviewId && x.start < x.end && (x.leave === 'item') === (x.leaveRate !== null)
  && (x.calculation === 'multirate') === !!x.basis && !!x.basis === !!x.rates);
type Entry = z.infer<typeof item>;
export type SetupStatus = 'applied' | 'held' | 'unknown';
export function setupEnabled() {
  return statementsEnabled() && process.env.CARE_RECORD_ATTENDANCE_V2_ORDINARY_PAYROLL_SETUP_ENABLED === 'true';
}
const ports = { permitted:setupEnabled, workspace:readSelfAttendanceActiveWorkspace };

async function read(probe:boolean) {
  if (!setupEnabled()) return null;
  const actor = await verificationWorkspace(ports);
  if (!actor) return null;
  const db = await createSessionClient();
  if (!setupEnabled()) return null;
  const result = await db.rpc('list_attendance_v2_statement_offers',{ p_org:actor.organizationId,p_probe:probe });
  if (result.error) throw sanitizeDbError(result.error,'readStatementOffers');
  if (!setupEnabled() || (await verificationWorkspace(ports))?.key !== actor.key) return null;
  return { actor, data:result.data };
}
export async function hasStatementSetup() {
  try { return (await read(true))?.data === true && setupEnabled(); }
  catch { return false; }
}
function live(entry:Entry) {
  return Date.parse(entry.expiresAt) > Date.now() && (entry.calculation === 'ordinary'
    || process.env.CARE_RECORD_ATTENDANCE_V2_MULTIRATE_CANDIDATE_ENABLED === 'true');
}
export async function readStatementSetup() {
  try {
    const result = await read(false);
    const data = z.array(item).min(1).max(100).safeParse(result?.data);
    if (!result || !data.success || !setupEnabled()) return null;
    const options = data.data.filter(live);
    return options.length ? { actor:result.actor, options } : null;
  } catch { return null; }
}
export async function applyStatementSetup(key:string,entry:Entry,form:FormData):Promise<SetupStatus> {
  let submitted = false;
  const current = async (accepted = false) => {
    const list = await readStatementSetup();
    return list?.actor.key === key && list.options.some(o => isDeepStrictEqual(o,{...entry,accepted}))
      && live(entry) && setupEnabled() ? list.actor : null;
  };
  try {
    if (Array.from(form.keys()).length !== 1 || entry.accepted || !entry.canReauthenticateWithPassword
      || !live(entry) || !setupEnabled()) return 'held';
    const password = z.string().min(1).max(1024).safeParse(form.get('password'));
    const actor = await current();
    if (!actor || !password.success) return 'held';
    const proof = await issueAttendanceV2OrdinaryPayrollSetupDecisionReauth(password.data,{
      organizationId:actor.organizationId,modeVersion:entry.mode,decisionId:entry.id,reviewId:entry.reviewId,
    });
    if (!/^[A-Za-z0-9_-]{43}$/u.test(proof.token) || !setupEnabled()) return 'held';
    const db = await createSessionClient();
    if (!await current()) return 'held';
    submitted = true;
    const response = await db.rpc('apply_attendance_v2_statement_offer',{
      p_org:actor.organizationId,p_id:entry.id,p_pin:entry.pin,p_token:proof.token,
    });
    if (response.error) throw sanitizeDbError(response.error,'applyStatementOffer');
    if (!setupEnabled() || !live(entry)) return 'unknown';
    if (response.data === false) return 'held';
    return response.data === true && await current(true) ? 'applied' : 'unknown';
  } catch { return submitted ? 'unknown' : 'held'; }
}
