import { z } from 'npm:zod@^4.3.6';
import { parseFormDocumentCandidate } from './form-document-candidate.ts';

// Stateless: never reads or alters tenant settings, accepts definitions only.
const field = z.strictObject({
  label:z.string().min(1).max(200),type:z.enum(['text','number','checkbox','time','select','section','multicheckbox']),
  required:z.boolean(),options:z.string().max(2000).optional(),hasDetail:z.boolean().optional(),
  detailMode:z.enum(['conditional','always']).optional(),detailLabel:z.string().max(200).optional(),
});
const evidence=z.string().min(1).max(200).describe('ページ・表・行などの根拠箇所。実記録の本文は含めない。');
const row=z.discriminatedUnion('kind',[
  z.strictObject({kind:z.literal('question'),evidence,existingId:z.string().max(255).optional(),field}),
  z.strictObject({kind:z.literal('fixed'),evidence,label:z.string().max(200),reason:z.string().max(300)}),
  z.strictObject({kind:z.literal('unsupported'),evidence,label:z.string().max(200),reason:z.string().max(300)}),
]);
export const formDocumentCandidateInput = z.object({candidate:z.strictObject({version:z.literal(1),rows:z.array(row).min(1).max(100)})});
export function prepareFormDocumentTool(candidate: unknown) {
  const parsed = parseFormDocumentCandidate(candidate);
  const output = {
    candidate: parsed,
    status: 'candidate_only',
    message: '帳票から抽出した設問候補です。CareRecordの利用者設定→記録フォーム→帳票から設問候補を確認で、候補JSONを貼り付け、現在のフォームとの差分を確認して選択・保存してください。既存設問・帳票タグ・固定メタデータは変更しません。',
  };
  return { structuredContent: output, content: [{type:'text' as const,text:JSON.stringify(output)}] };
}
