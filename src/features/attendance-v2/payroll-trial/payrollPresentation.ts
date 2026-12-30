const yen = new Intl.NumberFormat('ja-JP');
const hourInSeconds = BigInt(3_600);

export function exactYen(numerator: string | bigint): string {
  const n = BigInt(numerator);
  const negative = n < BigInt(0);
  const magnitude = negative ? -n : n;
  const whole = magnitude / hourInSeconds;
  const fraction = magnitude % hourInSeconds;
  const sign = negative ? '−' : '';
  if (!fraction) return `${sign}${yen.format(whole)}円`;
  if (!whole) return `${sign}${fraction}/3600円`;
  return `${sign}（${yen.format(whole)}円と${fraction}/3600円）`;
}

export function workDuration(seconds: number) {
  return `${Math.floor(seconds / 3_600)}時間${Math.floor(seconds / 60) % 60}分${seconds % 60 ? `${seconds % 60}秒` : ''}`;
}
