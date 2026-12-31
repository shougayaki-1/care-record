import { z } from 'zod';
import { readGroupTotal } from '@/app/app/attendance-v2/group-total/readGroupTotal';

const requestShape = z.strictObject({ release: z.uuid(), operation: z.enum(['api', 'export', 'cache']) });
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
function unavailable() {
  return Response.json({ state: 'unavailable' }, { status: 404, headers });
}

export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  const site = request.headers.get('sec-fetch-site');
  const { protocol, host } = new URL(request.url);
  // Next can canonicalize a loopback hostname. Use the browser-facing
  // authority for the same-origin check, never a forwarded host list.
  const authority = request.headers.get('host') ?? host;
  if ((origin && origin !== protocol + '//' + authority) || (site && site !== 'same-origin')
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json'
    || Number(request.headers.get('content-length')) > 512) return unavailable();
  try {
    const args = requestShape.safeParse(await request.json());
    if (!args.success) return unavailable();
    const value = await readGroupTotal(args.data);
    if (!value) return unavailable();
    if (args.data.operation === 'export') {
      return new Response('total_seconds\r\n' + value.totalSeconds + '\r\n', { headers: {
        ...headers, 'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': 'attachment; filename="attendance-total.csv"',
      } });
    }
    return Response.json(value, { headers });
  } catch { return unavailable(); }
}
