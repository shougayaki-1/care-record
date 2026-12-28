export function secondsLabel(seconds: number) {
  return `${Math.floor(seconds / 3600)}時間${Math.floor(seconds / 60) % 60}分${seconds % 60}秒`;
}

export const deadline = new Intl.DateTimeFormat('ja-JP', {
  timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
