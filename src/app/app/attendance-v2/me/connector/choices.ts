import 'server-only';

import { asNullableRpcArg } from '@/types/json';
import { z } from 'zod';
import { createSessionClient } from '@/utils/supabase/auth';
import { sanitizeDbError, withSafeError } from '@/utils/errors';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';

const invitation = z.strictObject({
  id: z.uuid(), resource: z.uuid(), connector: z.uuid(), confirmed: z.boolean(), stopOnly: z.boolean().optional(),
  purpose: z.enum(['own-payroll', 'rate-proposal', 'aggregate', 'leave-plan', 'shift-alternative']),
  expires: z.iso.datetime({ offset: true }),
});
const change = z.strictObject({ id: z.uuid(), choice: z.enum(['confirm', 'stop']) });

export async function readConnectorChoices() {
  return withSafeError('readConnectorChoices', async () => {
    const workspace = await readSelfAttendanceActiveWorkspace();
    if (!workspace) return null;
    const session = await createSessionClient();
    const { data, error } = await session.rpc('attendance_connector_choices', {
      p_org: workspace.organizationId, p_permit: asNullableRpcArg<string>(null), p_choice: 'list',
    });
    if (error) throw sanitizeDbError(error, 'attendance.connector.choices');
    const result = z.array(invitation).safeParse(data);
    return result.success ? result.data : null;
  });
}

export async function recordConnectorChoice(input: unknown) {
  return withSafeError('recordConnectorChoice', async () => {
    const workspace = await readSelfAttendanceActiveWorkspace();
    if (!workspace) return false;
    const changeRequest = change.safeParse(input);
    if (!changeRequest.success) return false;
    const { id, choice } = changeRequest.data;
    const session = await createSessionClient();
    // The locked RPC appends the decision and its audit event together.
    const { data, error } = await session.rpc('attendance_connector_choices', {
      p_org: workspace.organizationId, p_permit: id, p_choice: choice,
    });
    if (error) throw sanitizeDbError(error, 'attendance.connector.record');
    return z.strictObject({ state: z.literal(choice === 'confirm' ? 'confirmed' : 'stopped') }).safeParse(data).success;
  });
}
