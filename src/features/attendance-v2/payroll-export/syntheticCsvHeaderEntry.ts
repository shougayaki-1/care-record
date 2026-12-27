const maxBytes = 4096;
// This is an admission guard for browser inputs, not a decoder of uploaded files.
const encoder = new TextEncoder();

export type HeaderEntryIssue = 'multiple-lines' | 'too-large' | 'invalid-text';
type Entry = Readonly<{ text: string }> | Readonly<{ issue: HeaderEntryIssue }>;

export function validateSyntheticCsvHeaderEntry(value: string): Entry {
  // Bound UTF-16 allocation before UTF-8 encoding. Unpaired surrogates must not
  // silently become replacement characters when JS encodes browser text.
  if (value.length > maxBytes) return { issue: 'too-large' };
  if (/[\r\n\u0085\u2028\u2029]/u.test(value)) return { issue: 'multiple-lines' };
  if (/[\uD800-\uDFFF]/u.test(value)) return { issue: 'invalid-text' };
  if (encoder.encode(value).byteLength > maxBytes) return { issue: 'too-large' };
  return { text: value };
}

/** Accept a copied header with one physical line terminator, never select the
 * first line of a larger paste. Nothing is added to state on rejection. */
export function insertSyntheticCsvHeaderPaste(current: string, start: number, end: number, copiedText: string): Entry {
  if (copiedText.length > maxBytes + 2) return { issue: 'too-large' };
  const pasted = copiedText.replace(/\r?\n$/u, '');
  if (/[\r\n\u0085\u2028\u2029]/u.test(pasted)) return { issue: 'multiple-lines' };
  return validateSyntheticCsvHeaderEntry(current.slice(0, start) + pasted + current.slice(end));
}
