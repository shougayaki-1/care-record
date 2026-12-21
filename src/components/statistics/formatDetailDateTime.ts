// The detail views render the same fixed Japanese labels for desktop and mobile.
const detailDateTimeFormat = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
});

export function formatDetailDateTime(value: string): string {
    const date = new Date(value);
    // Intl.format throws for an invalid Date; the previous Date locale method did not.
    return Number.isNaN(date.getTime()) ? 'Invalid Date' : detailDateTimeFormat.format(date);
}
