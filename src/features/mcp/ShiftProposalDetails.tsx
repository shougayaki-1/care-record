import { Box, Typography } from '@/components/ui/mui';
import { shiftReferenceName } from '@/lib/mcpShiftUpdateReference';

type Reference = { id: string; name: string | null };
const dateTime = (value: string) => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'full', timeStyle: 'short' }).format(new Date(value));

// Shared presentation only: all target validation and confirmation are performed by the existing review flows.
export function ShiftProposalDetails({ title, start, end, segments, references }: {
  title: string; start: string; end: string;
  segments: Array<{ start_at: string; end_at: string; service_type_id?: string | null; staffs: Array<{ staff_id: string; staff_role_id?: string | null }> }>;
  references: { service_types: Reference[]; staffs: Reference[]; staff_roles: Reference[] };
}) {
  const nameOf = (items: Array<{ id: string; name: string | null }>, value?: string | null) =>
    value ? shiftReferenceName(items, value) ?? '確認できません' : '未設定';
  return <Box component="section" aria-label={title} sx={{ minWidth: 0, overflowWrap: 'anywhere', border: 1, borderColor: 'divider', p: 1.5 }}>
    <Typography component="h2" variant="h6" sx={{ mb: 1 }}>{title}</Typography>
    <Typography>開始: {dateTime(start)}／終了: {dateTime(end)}（日本時間）</Typography>
    {segments.length === 0 ? <Typography>サービス区間はありません。</Typography> : segments.map((segment, index) =>
      <Box key={index} component="section" sx={{ mt: 1 }} aria-label={`${title}の区間 ${index + 1}`}>
        <Typography>区間 {index + 1}: {dateTime(segment.start_at)} ～ {dateTime(segment.end_at)}</Typography>
        <Typography>サービス: {nameOf(references.service_types, segment.service_type_id)}</Typography>
        {segment.staffs.length === 0 ? <Typography>担当者なし</Typography> : segment.staffs.map((staff, staffIndex) =>
          <Typography key={staffIndex}>担当: {nameOf(references.staffs, staff.staff_id)}（役割: {nameOf(references.staff_roles, staff.staff_role_id)}）</Typography>)}
      </Box>)}
  </Box>;
}
