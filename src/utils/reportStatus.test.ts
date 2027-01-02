import { describe, expect, it } from 'vitest';
import { getContractReportStatusLabel, getReportStatusChipColor, getReportStatusLabel, REPORT_STATUS_LABELS } from './reportStatus';

describe('report status presentation', () => {
  it.each([
    ['draft', '下書き', 'default'],
    ['pending', '承認待ち', 'default'],
    ['approved', '承認済み', 'default'],
    ['remanded', '差戻し', 'warning'],
    ['unknown', '不明な状態', 'default'],
  ])('keeps %s identifiable by its label and appropriate tone', (status, label, tone) => {
    expect(getReportStatusLabel(status)).toBe(label);
    expect(getReportStatusChipColor(status)).toBe(tone);
  });

  it('keeps the established export and backup labels without changing ordinary UI wording', () => {
    expect(getContractReportStatusLabel('approved')).toBe('承認済');
    expect(REPORT_STATUS_LABELS.approved).toBe('承認済');
    expect(getReportStatusLabel('approved')).toBe('承認済み');
    expect(getReportStatusLabel('unknown', '記録あり')).toBe('記録あり');
  });
});
