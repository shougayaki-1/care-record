import 'server-only';

import { z } from 'zod';
import { withSafeError } from '@/utils/errors';
import { createSessionClient } from '@/utils/supabase/auth';
import { visitDutyDate, visitDutyPin } from '@/features/attendance-v2/visit-duty/visitDutyContract';
import { visitDutyEnabled, visitDutyReader } from '@/features/attendance-v2/visit-duty/visitDutyPorts';
import type { VisitDutyOwnPin } from '@/features/attendance-v2/visit-duty/visitDutyWeb';
import { readSelfAttendanceActiveWorkspace } from '../readSelfAttendanceWorkspace';

const card = z.strictObject({
  state: z.enum(['ready', 'linked']), marker: visitDutyPin,
  time: z.int().nonnegative().max(253402300799999),
});

type Source = Readonly<{ actorId: string; organizationId: string; sessionId: string }>;
async function current(subject: Source, pin: VisitDutyOwnPin) {
  if (!visitDutyEnabled()) return false;
  const actor = await readSelfAttendanceActiveWorkspace();
  if (!actor || actor.actorId !== subject.actorId || actor.organizationId !== subject.organizationId ||
    actor.sessionId !== subject.sessionId) return false;
  const latest = await visitDutyReader.readOwn(pin.workDate);
  return !!latest?.pin && latest.pin.workspace === pin.workspace && latest.pin.recordHash === pin.recordHash
    && visitDutyEnabled();
}

export async function readLinkedPunch(pin: VisitDutyOwnPin) {
  if (!visitDutyEnabled()) return null;
  const actor = await readSelfAttendanceActiveWorkspace();
  const date = visitDutyDate.safeParse(pin.workDate);
  if (!actor || !date.success) return null;
  const args = { p_org: actor.organizationId, p_day: date.data };
  const db = await createSessionClient();
  if (!visitDutyEnabled()) return null;
  const { data, error } = await db.rpc('review_attendance_v2_visit_punch', { ...args, p_action: 'open' });
  const parsed = card.safeParse(data);
  if (error || !parsed.success || !(await current(actor, pin))) return null;
  const { state, marker, time } = parsed.data;
  const hour = new Date(time).toLocaleTimeString('ja-JP', { timeZone: 'Asia/Tokyo', hourCycle: 'h23' });
  return { state, hour, selection: { actor, pin, marker, time } };
}

type Selection = NonNullable<Awaited<ReturnType<typeof readLinkedPunch>>>['selection'];
export async function linkVisitPunch({ actor, pin, marker, time }: Selection) {
  return withSafeError('linkVisitPunch', async () => {
    if (!(await current(actor, pin))) return false;
    const db = await createSessionClient();
    if (!visitDutyEnabled()) return false;
    const { data, error } = await db.rpc('review_attendance_v2_visit_punch', {
      p_org: actor.organizationId, p_day: pin.workDate, p_action: 'link', p_expected: marker,
    });
    const row = card.safeParse(data);
    return !error && row.success && row.data.state === 'linked' && row.data.marker === marker
      && row.data.time === time && await current(actor, pin);
  });
}
