import { readFileSync } from 'node:fs';
import { leaveSettings } from './leaveRequest';

// Same independently reviewed worker and calendar rule as the leave path.
// Set up the payroll binding through #231's confirmation and registration
// RPCs. Do not create a closing, a calculation or a statement here.
export function payrollSettings() {
  const source = leaveSettings();
  const payroll = source.indexOf('insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,employment_contract_id,');
  const bindings = source.indexOf('insert into private.attendance_v2_privilege_bindings', payroll);
  const shifts = source.indexOf('insert into public.clients', bindings);
  const contract = readFileSync('scripts/testing/contract-period-455.psql', 'utf8').split('insert into private.attendance_v2_statement_terms');
  if (payroll < 0 || bindings < 0 || shifts < 0 || contract.length !== 2) throw new Error('Synthetic payroll prerequisites changed');
  const identity = source.slice(0, payroll)
    .replace('create function pg_temp.k(n int)', String.raw`\if :{?operator_org}
update fixture_keys set id=(select m.user_id from public.organizations o join public.organization_members m
 on m.organization_id=o.id and m.role='owner' where o.name=:'operator_org') where i=12;
\endif
create function pg_temp.k(n int)`)
    .replace('pg_temp.k(110+j)', 'pg_temp.k(case when op is null then 251 else 110+j end)');
  const rules = source.slice(bindings, shifts)
    .replace("'from',pg_temp.today(),'until',pg_temp.today()+7", "'from',pg_temp.today()-89,'until',pg_temp.today()+19")
    .replaceAll('pg_temp.today(),pg_temp.today()+7', 'pg_temp.today()-89,pg_temp.today()+19');
  return [identity, rules, readFileSync('scripts/testing/statement-actors-301.psql', 'utf8'),
    readFileSync('scripts/testing/setup-payroll-292.psql', 'utf8'), contract[0]].join('\n');
}

export function acceptedTerms() {
  const contract = readFileSync('scripts/testing/contract-period-455.psql', 'utf8');
  return contract.slice(contract.indexOf('insert into private.attendance_v2_statement_terms'));
}
