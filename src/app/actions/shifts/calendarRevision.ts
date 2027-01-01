import 'server-only';

import { createHash } from 'node:crypto';
import type { ShiftListSource } from '@/features/shifts/adapters';

// Same ordered evidence as private.shift_calendar_revision. Keep sub-ms
// precision from PostgREST without exposing the raw segment assignments.
function stamp(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'invalid';
  const fraction = value.match(/\.(\d+)/)?.[1] ?? '';
  return date.toISOString().slice(0, -1) + fraction.padEnd(6, '0').slice(3, 6) + 'Z';
}

export function calendarRevision(shift: ShiftListSource) {
  const evidence = [
    ['p', shift.id, shift.organization_id, shift.client_id, shift.status, stamp(shift.start_at),
      stamp(shift.end_at), stamp(shift.updated_at)],
    ...shift.shift_staffs.map(staff => ['w', staff.staff_id]),
    ...shift.shift_segments.flatMap(segment => [
      ['g', segment.id, segment.service_type_id, stamp(segment.start_at), stamp(segment.end_at)],
      ...segment.shift_segment_staffs.map(staff => ['a', segment.id, staff.staff_id, staff.staff_role_id]),
    ]),
  ];
  return createHash('sha256').update(evidence.map(row => row.join('|')).sort().join('\n')).digest('hex');
}
