export function isServiceTimeEntered(value: string): boolean {
  return value !== '';
}

export function parseTravelExpenseAmount(value: string): number | null {
  return value === '' ? null : Number(value);
}

export function isValidTravelExpenseAmount(amount: number | null): boolean {
  return amount !== null && Number.isInteger(amount) && amount >= 0 && amount <= 100000;
}
