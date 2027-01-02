import 'server-only';

import { z } from 'zod';
import { asNullableRpcArg } from '@/types/json';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';

const row = z.strictObject({
  session: z.uuid(), client: z.uuid(), name: z.string(), created: z.iso.datetime({ offset: true }),
  attendance: z.boolean(), statements: z.boolean(),
});
const change = z.strictObject({
  session: z.uuid(), purpose: z.enum(['attendance', 'statements']), choice: z.enum(['allow', 'stop']),
});
export async function readMyOverviewChoices() {
  const workspace = await readSelfAttendanceActiveWorkspace();
  if (!workspace) return null;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('mcp_personal_overview_choices', {
    p_org: workspace.organizationId, p_session: asNullableRpcArg<string>(null),
    p_purpose: asNullableRpcArg<string>(null), p_choice: 'list',
  });
  const result = z.array(row).safeParse(data);
  return !error && result.success ? result.data : null;
}

export async function recordMyOverviewChoice(input: unknown) {
  const workspace = await readSelfAttendanceActiveWorkspace();
  const parsed = change.safeParse(input);
  if (!workspace || !parsed.success) return false;
  const { session, purpose, choice } = parsed.data;
  const db = await createSessionClient();
  const { data, error } = await db.rpc('mcp_personal_overview_choices', {
    p_org: workspace.organizationId, p_session: session, p_purpose: purpose, p_choice: choice,
  });
  return !error && z.strictObject({ state: z.literal(choice === 'allow' ? 'allowed' : 'stopped') }).safeParse(data).success;
}
