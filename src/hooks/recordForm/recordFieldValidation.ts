/** Match the timestamp rule already enforced by saveReport for all statuses. */
export function getRecordDateErrors(start: string, end: string): Partial<Record<'startDateTime' | 'endDateTime', string>> {
  const startAt = Date.parse(start);
  const endAt = Date.parse(end);
  if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) {
    return {
      ...(Number.isFinite(startAt) ? {} : { startDateTime: '開始日時を正しく入力してください' }),
      ...(Number.isFinite(endAt) ? {} : { endDateTime: '終了日時を正しく入力してください' }),
    };
  }
  return endAt <= startAt ? { endDateTime: '終了日時は開始日時より後にしてください' } : {};
}

export function isServiceTimeEntered(value: string): boolean {
  return value !== '';
}

export function parseTravelExpenseAmount(value: string): number | null {
  return value === '' ? null : Number(value);
}

export function isValidTravelExpenseAmount(amount: number | null): boolean {
  return amount !== null && Number.isInteger(amount) && amount >= 0 && amount <= 100000;
}
