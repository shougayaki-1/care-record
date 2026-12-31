import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { generateUser, setupNewOrg } from './helpers';
import { fixture } from './ownPublication';
import { payrollSettings } from './payrollPeriod';

test.skip(process.env.CARE_RECORD_ATTENDANCE_V2_ENABLED !== 'true', '専用の給与期間試験のみ');

function closingSql(overlap: boolean) {
  const part = (name: string) => readFileSync('scripts/testing/statement-' + name + '-301.psql', 'utf8');
  const local = (name: string) => readFileSync('scripts/testing/employer-' + name + '-293.psql', 'utf8');
  const setup = payrollSettings()
    .replace('when op is null then 251', 'when op is null then 250+j')
    .replace('relation_name,binding,pg_temp.today()-80',
      'relation_name,binding,(select greatest(pg_temp.today()-80,valid_from) from private.attendance_v2_privilege_bindings where version=binding)')
    .replaceAll("(pg_temp.today()-interval '1 month')", "(date_trunc('month',(pg_temp.today()-6)::timestamp)-interval '1 month')")
    .replace("'stackingOrder',null,'valuationUnit','hour')),", `'stackingOrder',null,'valuationUnit','hour'),
 jsonb_build_object('itemId',pg_temp.k(477),'economicKey',gen_random_uuid(),'basisRef',gen_random_uuid(),'basisTreatment','exclude',
  'creditRef',null,'creditTreatment','none','kind','statutory-premium','label','合成の時間外','rateRuleRef',gen_random_uuid(),
  'sourceRef',gen_random_uuid(),'stackingGroup',null,'stackingMode','coexist','stackingOrder',null,'valuationUnit','hour')),`);
  // The signed hourly contract includes a 25% premium, not a multirate item.
  const policy = part('policy').replaceAll('jsonb_array_length(m.items)', '1').replace(') a on true', ') a on false');
  const month = part('month').replace('then 36000 else 3600 end',
    'then 36000 when exists(select from private.attendance_v2_statement_terms where organization_id=pg_temp.k(1) and first_period_end=d+1) then 18000 else 3600 end');
  const submit = month.indexOf('create temp table responses as');
  const settings = local('assignments').split('-- Worker submits to each office.');
  if (submit < 0 || settings.length !== 2) throw new Error('Payroll month fixture changed');
  const value = part('value')
    .replace('select pg_temp.sign_in(13);', () => local('authority'))
    .replace("'proposedItemId',null,'noProposedBasisId',gen_random_uuid()",
      `'proposedItemId',case when category='ordinary-overtime' then pg_temp.k(477) end,
       'noProposedBasisId',case when category<>'ordinary-overtime' then gen_random_uuid() end`)
    .replace("m.items#>'{0,sourceRef}'))) body", `m.items#>'{0,sourceRef}'),
       jsonb_build_object('amountYen',null,'creditBasisRef',null,'creditCategory',null,
       'eligibilityBasisId',gen_random_uuid(),'itemId',pg_temp.k(477),'method','category-rate','proposedBps',2500,
       'rateRuleRef',m.items#>'{1,rateRuleRef}','sourceRef',m.items#>'{1,sourceRef}'))) body`);
  return [String.raw`\set overlap ${overlap}`, setup, policy, month.slice(0, submit), settings[0],
    month.slice(submit), settings[1], value, local('pay')].join('\n');
}

for (const overlap of [false, true]) {
  test(overlap ? '重複は一度だけ集計し、明示された配賦版まで金額を保留' : '他事業所の4時間を通算し、日超1時間と公開明細を照合',
    async ({ page }) => {
      test.setTimeout(420_000);
      const worker = generateUser();
      await setupNewOrg(page, worker);
      expect(fixture(worker.orgName, closingSql(overlap), [], 360_000)).toBe('checked');
    });
}
