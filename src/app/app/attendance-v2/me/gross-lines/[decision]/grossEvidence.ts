export function consistent([base, qualification, visits, visitRate, visit, seconds, hourly, overtime, shifts, shiftRate, night, travel, total]: number[]) {
  return base + qualification + visit + overtime + night + travel === total
    && visits * visitRate === visit && shifts * shiftRate === night
    && BigInt(seconds) * BigInt(hourly) === BigInt(overtime) * BigInt(3600);
}


export function matchesReleasedLines(amounts: number[], records: readonly { category: 'visit' | 'night'; no: number }[]) {
  if (amounts.length !== 13 || !amounts.every(n => Number.isSafeInteger(n) && n >= 0) || !consistent(amounts)) return false;
  for (const category of ['visit', 'night'] as const) {
    const numbers = records.filter(r => r.category === category).map(r => r.no);
    const count = category === 'visit' ? amounts[2] : amounts[8];
    if (numbers.length !== count || new Set(numbers).size !== count) return false;
  }
  return true;
}
