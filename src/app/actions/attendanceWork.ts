'use server';

import { z } from 'zod';
import {
  internalRows, workMutation, workPage, workQuery, workReceipt, workSettings,
  type WorkMutation, type WorkQuery, type WorkReceipt,
} from '@/features/attendance/work/contract';
import { asJson } from '@/types/json';
import { ExpectedActionError, sanitizeDbError, withActionResult } from '@/utils/errors';
import { assertOrgRole, createSessionClient } from '@/utils/supabase/auth';

type Client = Awaited<ReturnType<typeof createSessionClient>>;

function validate<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ExpectedActionError('VALIDATION_ERROR', '対象期間と入力内容を確認してください。');
  return parsed.data;
}

function read<T>(schema: z.ZodType<T>, response: {data: unknown; error: {code: string} | null}): T {
  if (response.error?.code === '42501') throw new ExpectedActionError('FORBIDDEN', 'この職員や操作に対する権限を確認してください。');
  const parsed = schema.safeParse(response.data);
  if (response.error || !parsed.success) throw sanitizeDbError(response.error, 'attendanceWork.read');
  return parsed.data;
}

export async function readWork(organizationId: string, raw: WorkQuery) {
  return withActionResult('readWork', async () => {
    await assertOrgRole(organizationId);
    const q = validate(workQuery, raw);
    const client = await createSessionClient();
    const args = { p_org: organizationId, p_start: q.start, p_end: q.end };
    const page = read(workPage, await client.rpc('read_attendance_work', {
      ...args, p_as_employee: q.employee, p_selected: q.selected, p_page: q.page,
      p_group: q.group, p_filter: q.filter,
    }));
    const reviews = q.employee || page.staff.some(s => s.review)
      ? read(internalRows, await client.rpc('read_attendance_internal', {
        ...args, p_author_only: q.employee, ...(q.selected ? {p_staff: q.selected} : {}),
      })).filter(r => page.staff.some(s => s.id === r.staffId && (q.employee || s.review)))
      : [];
    return { ...page, reviews };
  });
}

export async function readWorkSettings(organizationId: string) {
  return withActionResult('readWorkSettings', async () => {
    await assertOrgRole(organizationId);
    const client = await createSessionClient();
    return read(workSettings, await client.rpc('read_attendance_work_settings', {p_org: organizationId}));
  });
}

async function write(client: Client, org: string, item: WorkMutation) {
  const tx = { p_org: org, p_pin: item.pin, p_request: item.request };
  // The RPC owns the authorization check, immutable revision, idempotency
  // record and audit event in one transaction. Never retry a lost write here.
  switch (item.operation) {
    case 'internal':
      return client.rpc('review_attendance_internal', {
        ...tx, p_staff: item.staff, p_record: item.record, p_command: asJson(item.command),
      });
    case 'event':
      return client.rpc('record_attendance_event', {
        ...tx, p_staff: item.staff, p_day: item.date, p_as_employee: item.employee, p_command: asJson(item.command),
      });
    case 'claim':
      return client.rpc('record_attendance_visit_claim', {
        ...tx, p_staff:item.staff, p_day:item.date, p_report:item.report, p_billed:item.billed, p_burden:item.burden,
        p_reason:item.reason,
      });
    case 'settings':
      return client.rpc('set_attendance_work_settings', {...tx, p_command: asJson(item.command)});
    case 'close':
      return client.rpc('close_attendance_period', {
        ...tx, p_staff: item.staff, p_start: item.start, p_end: item.end, p_reason: item.reason, p_prior: item.prior,
      });
  }
}

export type WorkOutcome = WorkReceipt | {status:'unknown'|'unsent'|'denied'|'invalid'};

export async function saveWork(organizationId: string, raw: WorkMutation[]) {
  return withActionResult('saveWork', async () => {
    await assertOrgRole(organizationId);
    const items = validate(z.array(workMutation).min(1).max(100)
      .refine(rows => new Set(rows.map(r => r.request)).size === rows.length), raw);
    const client = await createSessionClient();
    const results: WorkOutcome[] = [];
    // Multiple selected decisions on one day share the displayed revision.
    // Only our own confirmed write may advance that exact precondition. An
    // intervening edit still fails the independent RPC check for the next job.
    const revisions = new Map<string,string>();
    let stop = false;
    for (const item of items) {
      if (stop) {
        results.push({status:'unsent'});
        continue;
      }
      try {
        const group = item.operation==='event' && !item.employee &&
          (item.command.verb==='approve' || item.command.verb==='remand')
          ? [item.staff,item.date,item.pin].join('/') : '';
        const pin = revisions.get(group);
        const {data, error} = await write(client, organizationId, pin ? {...item,pin} : item);
        if (error?.code === '42501') results.push({status:'denied'});
        else if (error?.code === 'CR409') results.push({status:'stale'});
        else if (error?.code === '23514' || error?.code?.startsWith('22')) results.push({status:'invalid'});
        else {
          const receipt = read(workReceipt, {data,error});
          if (group && receipt.status==='applied' && receipt.nextPin) revisions.set(group,receipt.nextPin);
          results.push(receipt);
        }
      } catch {
        results.push({status:'unknown'});
        stop = true;
      }
    }
    return results;
  });
}

export async function findWorkReceipts(organizationId: string, requests: string[]) {
  return withActionResult('findWorkReceipts', async () => {
    await assertOrgRole(organizationId);
    const ids = validate(z.array(z.uuid()).min(1).max(100), requests);
    const client = await createSessionClient();
    return read(z.array(z.object({request: z.uuid(), id: z.uuid()})),
      await client.rpc('read_attendance_work_receipts', {p_org:organizationId, p_requests:ids}));
  });
}
