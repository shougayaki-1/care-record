import { supabase } from '@/lib/supabase';
import { COMPREHENSIVE_TEMPLATE, type FormItem } from '@/constants/formTemplates';

export function isFormSchema(value: unknown): value is FormItem[] {
    return Array.isArray(value) && value.every(item =>
        item && typeof item.id === 'string' && item.id.trim() &&
        typeof item.label === 'string' &&
        ['text', 'number', 'checkbox', 'time', 'select', 'section', 'multicheckbox'].includes(item.type) &&
        (item.options == null || typeof item.options === 'string')
    ) && new Set(value.map(item => item.id)).size === value.length;
}

export async function loadSettings(orgId: string, clientId: string) {
    const [client, template, staff, assignments] = await Promise.all([
        supabase.from('clients').select('name, google_template_id').eq('id', clientId).eq('organization_id', orgId).single(),
        supabase.from('form_templates').select('schema').eq('client_id', clientId).maybeSingle(),
        supabase.from('staffs').select('id, name, user_id', { count: 'exact' })
            .eq('organization_id', orgId).is('archived_at', null)
            .order('sort_order', { ascending: true, nullsFirst: false }).order('name', { ascending: true }),
        supabase.from('assignments').select('staff_id, helper_id, default_travel_cost_yen', { count: 'exact' }).eq('client_id', clientId),
    ]);

    // An incomplete list must never become the input of the replacement RPC.
    const invalid = new Error('利用者設定を確認できませんでした');
    if (client.error || template.error || staff.error || assignments.error ||
        !client.data || typeof client.data.name !== 'string' || !client.data.name.trim() ||
        (client.data.google_template_id !== null && typeof client.data.google_template_id !== 'string') ||
        !Array.isArray(staff.data) || staff.data.length !== staff.count ||
        !Array.isArray(assignments.data) || assignments.data.length !== assignments.count) throw invalid;

    const schema = template.data === null
        ? COMPREHENSIVE_TEMPLATE.map(item => ({ ...item, id: crypto.randomUUID() }))
        : template.data.schema;
    if (!isFormSchema(schema)) throw invalid;

    const byUser = new Map<string, string>();
    const staffIds = new Set<string>();
    const staffs = staff.data.map(({ id, name, user_id: userId }) => {
        if (!id || typeof id !== 'string' || staffIds.has(id) || typeof name !== 'string' ||
            (userId !== null && (!userId || typeof userId !== 'string' || byUser.has(userId)))) throw invalid;
        staffIds.add(id);
        if (userId) byUser.set(userId, id);
        return { id, name, userId };
    });
    const costs: Record<string, string> = {};
    const ids: string[] = [];
    let assignmentsBlocked = false;
    for (const row of assignments.data) {
        const id = row.staff_id ?? (row.helper_id && byUser.get(row.helper_id));
        const cost = row.default_travel_cost_yen;
        if (cost !== null && (!Number.isInteger(cost) || cost < 0 || cost > 100000)) throw invalid;
        // Archived staff and legacy helpers may no longer occur in the active roster.
        // Do not present or save an incomplete replacement; the independent tabs remain usable.
        if (!id || !staffIds.has(id)) {
            assignmentsBlocked = true;
            continue;
        }
        if (id in costs) throw invalid;
        costs[id] = cost === null ? '' : String(cost);
        ids.push(id);
    }

    return { name: client.data.name, templateId: client.data.google_template_id ?? '',
        schema, newForm: template.data === null, staffs, ids, costs, assignmentsBlocked };
}

export function assignmentKey(ids: string[], costs: Record<string, string>) {
    return JSON.stringify([...ids].sort().map(id => [id, costs[id] ?? '']));
}
