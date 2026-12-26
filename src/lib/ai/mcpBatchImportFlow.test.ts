import { describe, expect, it } from 'vitest';
import { prepareImportBatch, mergeImportBatchResults } from '../../../supabase/functions/_shared/prepare-import-batch';
import type { CandidateInput } from '../../../supabase/functions/_shared/prepare-import-candidate';
const clear: CandidateInput = { meta: { date: '2026-11-01', start_at: '10:00', end_at: '11:00', client_name: 'A', helper_names: ['B'] }, values: {}, confidence: 'high', warnings: [] };
describe('MCP一括取込', () => {
  it('質問待ちと送信結果を入力順に対応付ける', () => {
    const items = [{ request_id: 'a', record: clear, send_anyway: false, allow_duplicate: false },
      { request_id: 'b', record: { ...clear, meta: { ...clear.meta, date: null } }, send_anyway: false, allow_duplicate: false },
      { request_id: 'c', record: clear, send_anyway: true, allow_duplicate: true }];
    const { results, pending } = prepareImportBatch(items, []);
    expect(pending.map(item => item.request_id)).toEqual(['a','c']);
    expect(mergeImportBatchResults(results, pending, [{ index: 1, request_id: 'a', status: 'submitted', candidate_id: '10000000-0000-4000-8000-000000000001', replayed: false }, { index: 2, request_id: 'c', status: 'possible_duplicate' }])).toEqual([
      { request_id: 'a', status: 'submitted', candidate_id: '10000000-0000-4000-8000-000000000001', replayed: false },
      expect.objectContaining({ request_id: 'b', status: 'needs_clarification' }),
      { request_id: 'c', status: 'possible_duplicate' },
    ]);
  });
  it('形式不正の行を分離し、ほかの行の送信を妨げない', () => {
    const { results, pending } = prepareImportBatch([{ request_id: 'bad', record: null, send_anyway: false, allow_duplicate: false },
      { request_id: 'good', record: clear, send_anyway: false, allow_duplicate: false }], []);
    expect(results[0]).toEqual({ request_id: 'bad', status: 'invalid_input' });
    expect(pending.map(item => item.request_id)).toEqual(['good']);
  });
  it('明示送信でも入力された利用者・担当者・シフトIDを対象の根拠にしない', () => {
    const id = '10000000-0000-4000-8000-000000000001';
    const record = { ...clear, meta: { ...clear.meta, client_id_candidate: id, helper_id_candidates: [id], shift_id: id } };
    const item = { request_id: 'a', send_anyway: true, allow_duplicate: true };
    const actual = prepareImportBatch([{ ...item, record }], []);
    expect(actual.pending).toHaveLength(1);
    expect(actual).toEqual(prepareImportBatch([{ ...item, record: clear }], []));
  });

  it('再送された確認待ち候補と処理済み候補を元の要求に対応付ける', () => {
    const { results, pending } = prepareImportBatch(['a', 'b'].map(request_id => ({
      request_id, record: clear, send_anyway: false, allow_duplicate: false,
    })), []);
    const first = { status: 'submitted', candidate_id: '10000000-0000-4000-8000-000000000001', replayed: true };
    const second = { status: 'already_processed', candidate_id: '10000000-0000-4000-8000-000000000002', replayed: true };
    expect(() => mergeImportBatchResults(results, pending, [
      { index: 1, request_id: 'a', ...first }, { index: 2, request_id: 'b', ...second, replayed: false },
    ])).toThrow('invalid_batch_response');
    expect(results).toEqual([]);
    expect(mergeImportBatchResults(results, pending, [
      { index: 1, request_id: 'a', ...first }, { index: 2, request_id: 'b', ...second },
    ])).toEqual([{ request_id: 'a', ...first }, { request_id: 'b', ...second }]);
  });

  it('要求IDの欠落・取り違えを拒否し、UUIDの大小文字差と拒否行のID省略を許容する', () => {
    const request_id = 'aaaaaaaa-0000-4000-8000-000000000001';
    const { results, pending } = prepareImportBatch([
      { request_id, record: clear, send_anyway: true, allow_duplicate: false },
    ], []);
    const row = { index: 1, status: 'submitted', candidate_id: '10000000-0000-4000-8000-000000000001', replayed: true };
    expect(() => mergeImportBatchResults(results, pending, [row])).toThrow('invalid_batch_response');
    expect(() => mergeImportBatchResults(results, pending, [{ ...row, request_id: row.candidate_id }]))
      .toThrow('invalid_batch_response');
    expect(mergeImportBatchResults(results, pending, [{ ...row, request_id: request_id.toUpperCase() }]))
      .toEqual([{ request_id, status: 'submitted', candidate_id: row.candidate_id, replayed: true }]);
    expect(mergeImportBatchResults([], pending, [{ index: 1, status: 'request_conflict' }]))
      .toEqual([{ request_id, status: 'request_conflict' }]);
  });

  it('対応しない件数や順序のDB応答を成功扱いしない', () => {
    const { results, pending } = prepareImportBatch([{ request_id: 'a', record: clear, send_anyway: false, allow_duplicate: false }], []);
    expect(() => mergeImportBatchResults(results, pending, [])).toThrow('invalid_batch_response');
    expect(() => mergeImportBatchResults(results, pending, [{ index: 2, status: 'submitted' }])).toThrow('invalid_batch_response');
  });
});
