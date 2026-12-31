// The correction RPC accepts whole seconds on ONE identified JST service day.
// No rounding, timezone conversion or implicit cross-midnight interpretation.
export function departureSecond(day: string, input: unknown): number | null {
  if (typeof input !== 'string') return null;
  const value = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/u.exec(input);
  if (!value || day !== value[1]) return null;
  const seconds = Number(value[2]) * 3600 + Number(value[3]) * 60 + Number(value[4] ?? '0');
  return seconds > 0 ? seconds : null;
}

export function canRepresentDeparture(originalMs: number, originalUntil: number) {
  return (originalMs - originalUntil) % 1000 === 0;
}
