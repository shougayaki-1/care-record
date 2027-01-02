import { rrulestr } from 'rrule';
import { buildFloatingDate } from '@/utils/googleSync';
import { buildPatternRuleString, computeOccurrenceDateTimes, jstDateStrFromOccurrence } from '@/utils/shiftRecurrence';
import { parseShiftPatternDraft, type ShiftPatternDraft } from '../../../supabase/functions/_shared/mcp-shift-pattern-candidates';

type Master = { id: string };
type Catalog = { organizationId: string; clients: Master[]; staffs: Master[]; serviceTypes: Master[]; staffRoles: Master[] };

export function importPatternDraft(text: string, catalog: Catalog): ShiftPatternDraft {
    if (text.length > 50000) throw new Error('候補は1件ずつ貼り付けてください。');
    let value: unknown;
    try { value = JSON.parse(text); } catch { throw new Error('候補のJSONを確認してください。'); }
    const draft = parseShiftPatternDraft(value);
    if (!draft || draft.organization_id !== catalog.organizationId.toLowerCase()) {
        throw new Error('現在の事業所の有効な候補を指定してください。');
    }
    const contains = (masters: Master[], id: string) => masters.some(m => m.id.toLowerCase() === id);
    if (!contains(catalog.clients,draft.client_id) || draft.segments.some(segment =>
        (segment.service_type_id !== null && !contains(catalog.serviceTypes,segment.service_type_id))
        || segment.staffs.some(staff => !contains(catalog.staffs,staff.staff_id)
            || (staff.staff_role_id !== null && !contains(catalog.staffRoles,staff.staff_role_id))))) {
        throw new Error('利用者・担当者・サービス・役割のいずれかを現在の選択肢で確認できません。');
    }
    return draft;
}

/** The exact existing monthly recurrence and overnight helper; this is a pure
 * preview, never an assertion of saved or newly generated shifts. */
export function previewPatternDraft(draft: ShiftPatternDraft, month: string) {
    if (!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('対象月を確認してください。');
    const [year,m] = month.split('-').map(Number);
    const days = new Date(Date.UTC(year,m,0)).getUTCDate();
    const rule = rrulestr(buildPatternRuleString(year,m,draft.start_time,`FREQ=WEEKLY;INTERVAL=1;BYDAY=${draft.weekdays.join(',')}`));
    return rule.between(buildFloatingDate(year,m,1,0,0),buildFloatingDate(year,m,days,23,59),true).map(date => ({
        day:jstDateStrFromOccurrence(date),...computeOccurrenceDateTimes(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate(),draft.start_time,draft.end_time)
    }));
}
