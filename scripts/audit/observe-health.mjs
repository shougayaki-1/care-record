export async function observeHealth(environment, origin, secret) {
  let category = 'archive_unavailable';
  try {
    if (!['staging', 'production'].includes(environment) || !secret || !origin) throw new Error();
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error();
    url.pathname = '/api/cron/archive-audit-v2';
    url.searchParams.set('mode', 'health');
    const response = await fetch(url, {
      redirect: 'error', signal: AbortSignal.timeout(30_000), cache: 'no-store',
      headers: { authorization: `Bearer ${secret}`, 'x-carerecord-environment': environment },
    });
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > 4096) throw new Error();
        chunks.push(part.value);
      }
    } finally { await reader.cancel(); }
    const result = JSON.parse(Buffer.concat(chunks).toString());
    if (response.status === 200 && result?.ok === true && result.critical === false && result.category === 'archive_current') return 'archive_current';
    if (response.status === 503 && result?.ok === false && result.critical === true
      && ['archive_stale', 'archive_incomplete'].includes(result.category)) category = result.category;
  } catch { /* Fixed category only. */ }
  return category;
}
