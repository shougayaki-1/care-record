// Only the existing auth-scoped RPC is called; no raw table access.
import { z } from 'npm:zod@^4.3.6';

const uuid = z.uuid();
const time = z.iso.datetime({ offset: true });
const row = z.object({
  candidate_id: uuid, created_at: time, source_file_name: z.string().max(255),
  status: z.literal('pending_review'), review_available: z.boolean(),
});
const resultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('pending_list'), items: z.array(row).max(50), has_more: z.boolean(),
    limit: z.number().int().min(1).max(50), offset: z.number().int().min(0).max(10000),
  }),
  row.extend({ payload: z.object({
    meta: z.record(z.string(), z.unknown()), values: z.record(z.string(), z.unknown()),
    warnings: z.array(z.string()).max(50), confidence: z.enum(['high', 'medium', 'low']),
  }) }),
  z.object({ status: z.literal('record_created'), candidate_id: uuid, report_id: uuid,
    report_status: z.enum(['draft','pending','approved','remanded']), reviewed_at: time }),
  z.object({ status: z.literal('unavailable'), candidate_id: uuid }),
]);

export const importReviewInputSchema = z.object({
  organization_id: uuid,
  candidate_id: uuid.optional().describe('候補受付または一覧で確認したIDのみ'),
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).max(10000).default(0),
});

export function validateImportReviewResult(raw: unknown, args: z.infer<typeof importReviewInputSchema>, appOrigin: string | undefined) {
  const result = resultSchema.safeParse(raw);
  if (!result.success) throw new Error('invalid_candidate_result');
  const data = result.data;
  if (args.candidate_id) {
    if (data.status === 'pending_list' || data.candidate_id.toLowerCase() !== args.candidate_id.toLowerCase()) throw new Error('invalid_candidate_result');
  } else if (data.status !== 'pending_list' || data.limit !== args.limit || data.offset !== args.offset || data.items.length > args.limit
    || (data.has_more && data.items.length !== args.limit)
    || new Set(data.items.map(item => item.candidate_id.toLowerCase())).size !== data.items.length) {
    throw new Error('invalid_candidate_result');
  }
  let reviewUrl: string | null = null;
  if (data.status === 'pending_review' && data.review_available) {
    try {
      const origin = new URL(appOrigin ?? '');
      if (origin.protocol === 'https:' && !origin.username && !origin.password && origin.pathname === '/' && !origin.search && !origin.hash)
        reviewUrl = new URL('/app/ai-candidates?candidate_id=' + data.candidate_id, origin).href;
    } catch { /* No untrusted or guessed Web link. */ }
  }
  return {
    ...data,
    ...(data.status === 'pending_review' ? {
      review_url: reviewUrl,
      message: '候補は正式記録ではありません。管理者がMCPと同じ事業所に切り替え、指定候補と原本を照合し、既存の正式承認を行ってください。',
    } : data.status === 'unavailable' ? {
      message: '候補・正式記録の状態を確認できません。未処理や失敗とは断定できません。再送する前にCareRecordで確認してください。',
    } : data.status === 'record_created' ? {
      message: '正式記録の作成を既存の出典情報で確認しました。現在の記録状態は report_status です。',
    } : { message: '確認待ち候補のみの一覧です。正式記録や却下の件数は含みません。' }),
  };
}
