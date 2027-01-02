import { z } from 'npm:zod@^4.3.6';
import { recordEntryGuidance } from './mcp-record-workflow.ts';
import defaultTemplate from './default-form-template.json' with { type: 'json' };

// The exact properties consumed by the existing Web record form. Unknown
// template metadata is not exposed to an external AI client.
const question = z.object({
  id: z.string().min(1), label: z.string(), required: z.boolean(),
  type: z.enum(['text', 'number', 'checkbox', 'time', 'select', 'section', 'multicheckbox']),
  options: z.string().optional(), hasDetail: z.boolean().optional(),
  detailMode: z.enum(['conditional', 'always']).optional(), detailLabel: z.string().optional(),
});
const response = z.object({ client_id: z.guid(), schema: z.array(question).max(200).nullable() });
const separateFields = new Set(['service_time', 'travel_time', 'round_trip_distance_km', 'travel_cost_yen']);

export async function readClientRecordForm(
  clientId: string,
  appOrigin: string | undefined,
  read: () => PromiseLike<{ data: unknown; error: unknown }>,
) {
  try {
    const { data, error } = await read();
    if (error) throw new Error();
    const parsed = response.parse(data);
    if (parsed.client_id.toLowerCase() !== clientId.toLowerCase()) throw new Error();
    const form = (parsed.schema ?? z.array(question).parse(defaultTemplate)).filter(item => !separateFields.has(item.id));
    if (new Set(form.map(item => item.id)).size !== form.length) throw new Error();
    const entry = recordEntryGuidance(appOrigin).web_url;
    return {
      web_url: entry ? entry + '/' + parsed.client_id : null,
      client_id: parsed.client_id, form, source: parsed.schema === null ? 'default' : 'client',
      form_kind: 'ordinary_record', formal_write_supported: false,
      message: '選択した利用者の現在のWeb記録フォームです。必須・補足項目と実績日時・職員・サービス・区間・交通費はWebで最終確認してください。正式な新規作成や提出はCareRecordで本人が行います。フォームの取得は保存権限の保証ではありません。',
    };
  } catch {
    throw new Error('正式記録フォームを取得できません。対象利用者と権限を確認してください。既定フォームで代用しないでください。');
  }
}
