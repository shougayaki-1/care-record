import { describe, expect, it } from 'vitest';
import { insertSyntheticCsvHeaderPaste, validateSyntheticCsvHeaderEntry } from './syntheticCsvHeaderEntry';

const example = 'record_id,worked_time,gross_yen';

describe('browser header-only input boundary', () => {
  it('accepts a single copied line including an optional terminal CRLF, preserving raw aliases and BOM', () => {
    expect(insertSyntheticCsvHeaderPaste('first,last', 0, 10, `\uFEFF${example}\r\n`)).toEqual({ text: `\uFEFF${example}` });
    expect(insertSyntheticCsvHeaderPaste('record_id,,gross_yen', 10, 10, 'worked_time')).toEqual({ text: example });
  });
  it.each(['\nfixture,1,0', '\r\nfixture,1,0', '\n\n', '\r', '\u0085fixture', '\u2028fixture', '\u2029fixture'])(
    'rejects the entire multiline text or paste, not merely its second line %#', tail => {
      expect(insertSyntheticCsvHeaderPaste('', 0, 0, example + tail)).toEqual({ issue: 'multiple-lines' });
      expect(validateSyntheticCsvHeaderEntry(example + tail)).toEqual({ issue: 'multiple-lines' });
    });
  it('limits Unicode by bytes without normalizing aliases or cutting a pasted string', () => {
    const bounded = 'あ'.repeat(1365) + 'a';
    expect(validateSyntheticCsvHeaderEntry(bounded)).toEqual({ text: bounded });
    expect(validateSyntheticCsvHeaderEntry(bounded + 'あ')).toEqual({ issue: 'too-large' });
    expect(insertSyntheticCsvHeaderPaste('x', 1, 1, `${bounded}\r\n`)).toEqual({ issue: 'too-large' });
    expect(insertSyntheticCsvHeaderPaste('', 0, 0, 'a'.repeat(50_000))).toEqual({ issue: 'too-large' });
  });
  it('rejects unpaired UTF-16 rather than inspecting silently altered text', () => {
    expect(validateSyntheticCsvHeaderEntry('unpaired\uD800')).toEqual({ issue: 'invalid-text' });
    expect(validateSyntheticCsvHeaderEntry('絵文字🙂')).toEqual({ text: '絵文字🙂' });
  });
});
