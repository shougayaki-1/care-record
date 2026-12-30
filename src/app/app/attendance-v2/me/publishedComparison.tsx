import 'server-only';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { readAttendanceV2SelfContext } from '@/features/attendance-v2/access/selfReadContext';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { createSessionClient } from '@/utils/supabase/auth';
import { readSelfAttendanceActiveWorkspace } from './readSelfAttendanceWorkspace';
import { secondsLabel } from '../admin/closing/closePresentation';

const result = z.strictObject({
  purpose: z.string(), day: z.iso.date(), measures: z.array(z.number().int().nonnegative()).min(1).max(32),
});

async function read(decision: string, purpose: string) {
  if (!isAttendanceV2RuntimePermitted() || !z.uuid().safeParse(decision).success) return null;
  const actor = await readSelfAttendanceActiveWorkspace();
  if (!actor) return null;
  const own = await readAttendanceV2SelfContext({ organizationId: actor.organizationId, projection: 'current' });
  if (own.status !== 'available-context' || own.mode !== 'formal' || own.actorId !== actor.actorId) return null;
  const db = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const { data, error } = await db.rpc('read_attendance_v2_published_comparison', {
    p_org: actor.organizationId, p_mode: own.modeVersion, p_grant: own.grantVersion, p_decision: decision,
  });
  const parsed = result.safeParse(data);
  if (error || !parsed.success || parsed.data.purpose !== purpose) return null;
  const after = await readSelfAttendanceActiveWorkspace();
  if (!after || after.sessionId !== actor.sessionId || after.actorId !== actor.actorId
    || after.organizationId !== actor.organizationId || !isAttendanceV2RuntimePermitted()) return null;
  return parsed.data;
}

type Unit = 'seconds' | 'half-days' | 'yen' | 'percent' | 'visits' | 'shifts';
function format(value: number, unit: Unit) {
  if (unit === 'seconds') return secondsLabel(value);
  if (unit === 'half-days') return (value / 2) + '日';
  return value.toLocaleString('ja-JP') + ({ yen: '円', percent: '%', visits: '件', shifts: '回' })[unit];
}

export async function publishedComparison(decision: string, purpose: string, title: string, note: string,
  fields: readonly [string, Unit][], consistent: (values: number[]) => boolean,
  explanation?: (values: number[]) => React.ReactNode) {
  const row = await read(decision, purpose).catch(() => null);
  if (!row || row.measures.length !== fields.length || !consistent(row.measures)) notFound();
  return <PageLayout>
    <InnerPageHeader title={title} titleComponent="h1" />
    <PageBody maxWidth="sm"><SectionCard><Stack spacing={2}>
      <Typography>比較版の公開日（日本時間） <time dateTime={row.day}>{row.day}</time></Typography>
      <Stack component="dl" spacing={1}>
        {fields.map(([name, unit], i) => <Stack key={name} direction="row" justifyContent="space-between" gap={2}>
          <Typography component="dt" color="text.secondary">{name}</Typography>
          <Typography component="dd" sx={{ m: 0, fontVariantNumeric: 'tabular-nums' }}>{format(row.measures[i], unit)}</Typography>
        </Stack>)}
      </Stack>
      {explanation?.(row.measures)}
      <Typography variant="body2">{note}</Typography>
    </Stack></SectionCard></PageBody>
  </PageLayout>;
}
