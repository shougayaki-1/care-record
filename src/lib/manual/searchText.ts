export function normalizeManualQuery(value: string): string {
  return value.normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, character => String.fromCharCode(character.charCodeAt(0) - 0x60))
    .replace(/\s+/g, '');
}
