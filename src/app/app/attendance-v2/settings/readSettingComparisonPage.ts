import 'server-only';

import { z } from 'zod';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { AttendanceV2SettingDisplayLabel, readPersistedAttendanceSettingComparison } from '@/features/attendance-v2/settings-resolution/readPersistedSettingComparison';
import { isAttendanceCivilDate } from '@/features/attendance-v2/settings-resolution/resolveAttendanceSetting';
import { createSessionClient, getAuthedUser } from '@/utils/supabase/auth';

const uuid = z.uuid();
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const labels = {
  'employer-staff': '使用者・職員',
  'employment-contract': '雇用契約',
  'payroll-contract': '給与契約',
  'contract-and-work-condition': '契約・勤務条件',
  'workplace': '勤務先',
  'permission-scope': '権限の範囲',
} as const;
const axis = z.enum(['employer-staff','employment-contract','payroll-contract',
  'contract-and-work-condition','workplace','permission-scope']);
const choices = z.array(z.strictObject({
  organizationId: uuid, actorId: uuid, modeVersion: version, grantVersion: version,
  headVersion:version.nullable(),axis,label:AttendanceV2SettingDisplayLabel.nullable(),
})).min(1).max(13);

const displayLabels = {
  'source-selection':'入力元',
  'schedule-rules':'勤務予定のルール',
  'display-rules':'勤怠の表示',
  'effective-conditions':'適用条件',
} as const;
const layers = {
  organization: '法人共通', workplace: '事業所', group: 'グループ', staff: '職員',
} as const;
type Choice = z.infer<typeof choices>[number];
type OriginLabel = { layer: string; from: string; until: string | null };
type DisplayRow = Readonly<{
  key:string; axisLabel:string; value?: string; source?: readonly OriginLabel[]; held?: string;
  noApplicableValue?: true;
}>;
type ComparisonPage =
  | Readonly<{ kind:'hidden' }>
  | Readonly<{ kind:'invalid-date' | 'held'; date:string }>
  | Readonly<{ kind:'ready'; date:string; rows:readonly DisplayRow[] }>;

const hidden = { kind:'hidden' } as const;

function jstToday(): string {
  const jst = new Intl.DateTimeFormat('en-CA',{
    year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Asia/Tokyo',
  });
  const parts = jst.formatToParts(new Date());
  return ['year','month','day'].map(k => parts.find(p => p.type === k)?.value).join('-');
}

function pickDate(raw: unknown, today: string): string | null {
  if (raw === undefined) return today;
  // Duplicate form parameters and Gregorian overflow never trigger data reads.
  return typeof raw === 'string' && isAttendanceCivilDate(raw) ? raw : null;
}

async function listing() {
  if (!isAttendanceV2RuntimePermitted()) return null;
  const { id: actorId } = await getAuthedUser();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const db = await createSessionClient();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const profile = await db.from('profiles').select('last_organization_id').eq('id',actorId).maybeSingle();
  if (!isAttendanceV2RuntimePermitted()) return null;
  const selection = uuid.safeParse(profile.data?.last_organization_id);
  // The stored preference is not authorization and is neither guessed nor replaced.
  if (profile.error || !selection.success) return null;
  const organizationId = selection.data;
  const { error,data } = await db.rpc('list_attendance_v2_setting_comparison_selections',{ p_organization_id:organizationId });
  const found = choices.safeParse(data);
  if (error || !found.success || found.data.some(c => c.actorId !== actorId || c.organizationId !== organizationId)) return null;
  const IDs = found.data.map(c => c.grantVersion);
  if (new Set(IDs).size !== found.data.length || found.data.some(c=>c.modeVersion!==found.data[0].modeVersion)) return null;
  return { actorId,organizationId,rows:found.data };
}

async function view(row: Choice,date: string): Promise<DisplayRow> {
  const { axis,organizationId,grantVersion } = row;
  const label = { key:row.label ? displayLabels[row.label] : '比較設定',axisLabel:labels[axis] };
  // A missing visible head can also mean the current head is unavailable in
  // this read scope. Only the resolver's verified unset result proves absence
  // of a comparison value for the selected date.
  if (row.headVersion === null) return { ...label, held:'この照会では比較に使える版を確認できません。' };
  const result = await readPersistedAttendanceSettingComparison({ organizationId,grantVersion,onDate:date }, {
    actorId:row.actorId,axis,label:row.label,modeVersion:row.modeVersion,headVersion:row.headVersion,
  });
  if (result.status !== 'comparison-only') {
    const cause = result.status === 'unresolved' ? result.reason : null;
    if (cause === 'unset') {
      return { ...label, held:'この日に適用される比較値はありません。', noApplicableValue:true };
    }
    return { ...label, held: cause==='priority-held' ? 'グループの優先順位を確認してください。'
      : cause==='read-failed' ? '設定の取得に失敗しました。再度読み込んでください。'
      : cause==='snapshot-mismatch' ? '設定の対象または版が一致しません。再度読み込んでください。'
      : cause==='configuration-held' ? '適用条件と設定の重複を確認してください。'
      : cause==='projection-held' ? 'この設定値は表示対象外です。' : 'この日の設定値を確認できません。' };
  }
  const value = typeof result.value === 'boolean' ? result.value ? '有効' : '無効' : result.value.toLocaleString('ja-JP');
  const origins = result.origins.map(o => ({ layer:layers[o.layer],from:o.from,until:o.until }));
  const source = Array.from(new Map(origins.map(o => [JSON.stringify(o),o])).values());
  return { ...label, value, source };
}

export async function readSettingComparisonPage(rawDate?: unknown): Promise<ComparisonPage> {
  if (!isAttendanceV2RuntimePermitted()) return hidden;
  const today = jstToday();
  const date = pickDate(rawDate,today);
  try {
    const before = await listing();
    if (!before || !isAttendanceV2RuntimePermitted()) return hidden;
    if (date === null) return { kind:'invalid-date',date:today };
    if (before.rows.length > 12) return { kind:'held',date };
    const duplicateLabels = new Set<string>();
    const firstByLabel = new Map<string,Choice>();
    for (const row of before.rows) {
      const label = `${row.axis}:${row.label ?? 'held'}`;
      if (firstByLabel.has(label)) duplicateLabels.add(label);
      else firstByLabel.set(label,row);
    }
    const results: DisplayRow[] = [];
    // No more than 3 concurrent exact lookups, independent of grant count.
    const entries = [...firstByLabel];
    for (let i=0; i<entries.length; i+=3) {
      const group = await Promise.all(entries.slice(i,i+3).map(([key,row]) => duplicateLabels.has(key)
        ? { key:row.label ? displayLabels[row.label] : '比較設定',axisLabel:labels[row.axis],held:'複数の対象があります。この画面では区別できません。' }
        : view(row,date)));
      results.push(...group);
    }

    // A concurrent office change, stop or grant/head replacement must not
    // release the page accumulated before the change.
    if (!isAttendanceV2RuntimePermitted()) return hidden;
    const after = await listing();
    if (!after || !isAttendanceV2RuntimePermitted()) return hidden;
    if (before.actorId !== after.actorId || before.organizationId !== after.organizationId
      || JSON.stringify(before.rows) !== JSON.stringify(after.rows)) return { kind:'held',date };
    return { kind:'ready',date,rows:results };
  } catch {
    return hidden;
  }
}
