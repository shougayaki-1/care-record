// The detail views render the same fixed Japanese labels for desktop and mobile.
const detailDateTimeFormat = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});

export function formatDetailDateTime(value: string): string {
    // A bare local date/time has no unambiguous instant. Never borrow the device timezone.
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return 'Invalid Date';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Invalid Date';
    const minute = detailDateTimeFormat.format(date);
    const seconds = date.getUTCSeconds(); // whole-minute offsets preserve seconds
    const fraction = /\.(\d{1,6})(?:Z|[+-]\d{2}:?\d{2})$/i.exec(value)?.[1].replace(/0+$/, '');
    if (!seconds && !fraction) return minute;
    return `${minute}:${String(seconds).padStart(2, '0')}${fraction ? '.' + fraction : ''}`;
}
