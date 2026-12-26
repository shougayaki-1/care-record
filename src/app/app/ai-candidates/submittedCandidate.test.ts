import { describe, expect, it } from 'vitest';
import type { RawExtractionResult } from '@/lib/ai/mcpCandidateSchema';
import { prepareSubmittedCandidate, selectSubmittedClient, visibleReviewRow, type SubmittedRow } from './submittedCandidate';

const raw: RawExtractionResult = {
  meta: {
    date: '2026-12-22', start_at: '09:00', end_at: '10:00',
    client_name: '利用者 Ａ', helper_names: ['担当 Ｂ'], client_id_candidate: 'c1', helper_id_candidates: ['s1'],
  },
  values: { custom: '合成回答' }, confidence: 'high', warnings: [],
};
const clients = [{ id: 'c1', name: '利用者A' }, { id: 'c2', name: '利用者　Ａ' }];
const helpers = [{ id: 's1', name: '担当B' }, { id: 's2', name: '担当　Ｂ' }];
const custom = [{ id: 'custom', label: '合成専用項目', type: 'text' as const, required: false }];
const templates = { c1: custom, c2: custom };

describe('submitted candidate name matching', () => {
  it.each([false, true])('does not select a namesake or their template (reversed=%s)', reverse => {
    const row = prepareSubmittedCandidate(raw, reverse ? [...clients].reverse() : clients,
      reverse ? [...helpers].reverse() : helpers, templates);
    expect(row.clientId).toBeNull();
    expect(row.helperId).toBeNull();
    expect(row.result.values).not.toHaveProperty('custom');
  });

  it('preserves a unique client template while leaving an ambiguous helper unset', () => {
    const row = prepareSubmittedCandidate(raw, clients.slice(0, 1), helpers, templates);
    expect(row.clientId).toBe('c1');
    expect(row.helperId).toBeNull();
    expect(row.result.values).toEqual(raw.values);
  });

  it('keeps the unique helper when the client and its form are unresolved', () => {
    const row = prepareSubmittedCandidate(raw, clients, helpers.slice(0, 1), templates);
    expect(row.clientId).toBeNull();
    expect(row.helperId).toBe('s1');
    expect(row.result.values).not.toHaveProperty('custom');
  });

  it.each([['s1', 's2'], ['s2'], []])('does not choose between two different named staff (%#)', (...ids) => {
    const meta = { ...raw.meta, helper_names: ['担当B', '担当C'], helper_id_candidates: ids };
    const distinct = [helpers[0], { id: 's2', name: '担当C' }];
    for (const staff of [distinct, [...distinct].reverse()]) {
      expect(prepareSubmittedCandidate({ ...raw, meta }, clients, staff, templates).helperId).toBeNull();
    }
  });

  it('keeps one person when the same name is repeated with different spacing', () => {
    const meta = { ...raw.meta, helper_names: ['担当B', '担当 Ｂ'] };
    expect(prepareSubmittedCandidate({ ...raw, meta }, clients, helpers.slice(0, 1), templates).helperId).toBe('s1');
  });

  it('preserves unique width and spacing matches without ID hints', () => {
    const meta = { ...raw.meta, client_id_candidate: null, helper_id_candidates: [] };
    const row = prepareSubmittedCandidate({ ...raw, meta }, clients.slice(0, 1), helpers.slice(0, 1), templates);
    expect(row).toMatchObject({ clientId: 'c1', helperId: 's1', result: { values: raw.values } });
  });
});

describe('manual client selection for a submitted candidate', () => {
  const source = { ...raw, values: { custom: '原回答', secondOnly: '個別回答', sputum_suction: true } };
  const forms = { c1: custom, c2: [...custom, { ...custom[0], id: 'secondOnly' }] };
  const initial: SubmittedRow = {
    id: 'candidate', fileIndex: 0, fileName: '合成', fileType: '', previewUrl: null, fileCount: 1,
    status: 'pending', date: '2026-12-21', startAt: '13:00', endAt: '14:00', travelCostYen: '50',
    ...prepareSubmittedCandidate(source, clients, helpers, forms), source: { raw: source, drafts: new Map() },
  };
  const select = (row: SubmittedRow, id: string | null) => selectSubmittedClient(row, id, clients, helpers, forms);

  it('keeps the original private until selection and restores only fields in that client form', () => {
    expect(visibleReviewRow(initial)).not.toHaveProperty('source');
    expect(initial.result?.values).toEqual({});
    expect(JSON.stringify(visibleReviewRow(initial))).not.toMatch(/個別回答|原回答|secondOnly/);
    const selected = select(initial, 'c2');
    expect(selected.result?.values).toEqual({ custom: '原回答', secondOnly: '個別回答' });
    expect(select(selected, null).result?.values).toEqual({});
    expect(select(selected, 'c1').result?.values).toEqual({ custom: '原回答' });
    expect(select(initial, 'unlisted')).toBe(initial);
  });

  it('scopes changes and removals to each client without overwriting corrected times and costs', () => {
    const first = select(initial, 'c2');
    const edited = { ...first, result: { ...first.result!, values: { custom: '修正済' } } };
    const other = select(edited, 'c1');
    expect(other.result?.values).toEqual({ custom: '原回答' });
    expect(JSON.stringify(visibleReviewRow(other))).not.toContain('修正済');
    const back = select(select(other, null), 'c2');
    expect(back.result?.values).toEqual({ custom: '修正済' });
    expect(back).toMatchObject({ date: initial.date, startAt: '13:00', endAt: '14:00', travelCostYen: '50' });
    expect(select(initial, 'c2').result?.values).toEqual({ custom: '原回答', secondOnly: '個別回答' });
  });

  it('preserves an uncertain approval notice across client changes', () => {
    const saveError = '承認結果を確認できませんでした。';
    expect(select({ ...initial, saveError }, 'c2').saveError).toBe(saveError);
  });

  it('falls back to the default form only after selecting a client without a custom form', () => {
    expect(selectSubmittedClient(initial, 'c1', clients, helpers, {}).result?.values).toEqual({ sputum_suction: true });
  });
});
