import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import type { generateUser } from './helpers';
import { fixture } from './ownPublication';
import { payrollSettings } from './payrollPeriod';

export const roles = ['reviewer', 'finalizer', 'publisher', 'issuer', 'reader'];
export const x10 = process.env.CARE_RECORD_ATTENDANCE_V2_MULTIRATE_CANDIDATE_ENABLED === 'true';
export const statementSql = (part: string) => readFileSync('scripts/testing/statement-' + part + '-301.psql','utf8');

export function statementMonthSql() {
  // Pick the latest month with at least six subsequent days for the
  // adjoining week. Use the exact registered rate source for this contract.
  let source = payrollSettings()
    .replaceAll("(pg_temp.today()-interval '1 month')", "(date_trunc('month',(pg_temp.today()-6)::timestamp)-interval '1 month')");
  let material = statementSql('value');
  if (x10) {
    const master = source.indexOf('insert into private.attendance_v2_payroll_item_master_offers');
    const start = source.indexOf("jsonb_build_array(jsonb_build_object('itemId'", master);
    const end = source.indexOf(",\n '{\"amountBasisId\"", start);
    const packet = material.indexOf('with packet as (');
    if (master < 0 || start < 0 || end < 0 || packet < 0) throw new Error('Payroll source fixture changed');
    source = source.slice(0, start) + statementSql('items') + source.slice(end);
    material = material.slice(0, packet) + statementSql('multirate');
  }
  return [source, statementSql('policy'), statementSql('month'), material].join('\n');
}

export function closeMonth(org: string, actors: ReturnType<typeof generateUser>[]) {
  const input = statementMonthSql();
  const value = fixture(org, input, roles.flatMap((role, i) => ['-v','statement_' + role + '=' + actors[i].orgName]), 120_000);
  expect(value).toMatch(/^[a-f0-9-]{36}\|(28|29|30|31)$/);
  const [id, days] = value!.split('|');
  return x10 ? { id, seconds: (Number(days) + 5 * 9) * 3600, overtime: 36000, gross: 306150 }
    : { id, seconds: Number(days) * 3600, overtime: 0, gross: Number(days) * 1500 };
}

