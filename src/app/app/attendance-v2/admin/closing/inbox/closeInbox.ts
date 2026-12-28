import 'server-only';

import { z } from 'zod';
import { pinWorkspace, workspaceSchema } from '../../identity/additional/additionalIdentityWeb';

const lane = z.enum(['month', 'nonwork']);
const id = z.uuid().regex(/^[a-f0-9-]{36}$/u);
// Match the individual ticket's display label. Reject hidden characters even
// at the edges before trimming spaces that PostgreSQL's btrim leaves behind.
const label = z.string().refine(v => !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(v)).trim().min(1).max(120);
const expiry = z.iso.datetime({ offset: true });
const cursorSchema = z.strictObject({ after: id, lane });
const item = z.strictObject({
  caseId: id, lane, target: z.iso.date(), workerLabel: label, officeLabel: label, expiresAt: expiry,
});
const list = z.strictObject({
  status: z.literal('ready'), items: z.array(item).max(20), hasMore: z.boolean(), expiresAt: expiry,
});
const admission = z.strictObject({ status: z.literal('available'), lane, caseId: id, expiresAt: expiry });

export const closeInboxPath = '/app/attendance-v2/admin/closing/inbox';
type Cursor = z.infer<typeof cursorSchema>;
export type AssignedClose = z.infer<typeof item>;
export type CloseInboxPorts = Readonly<{
  permitted: () => boolean;
  workspace: () => Promise<unknown>;
  read: (organizationId: string, entryOnly: boolean, cursor?: Cursor) => Promise<unknown>;
}>;

// Do not use a successful menu admission to open any ticket. Both the page
// and the existing ticket reader independently re-authorize in this session.
async function verifiedRead<T extends { expiresAt: string }>(
  ports: CloseInboxPorts, parse: (raw: unknown) => T | undefined, entryOnly: boolean, cursor?: Cursor,
  beforeFinal?: () => Promise<unknown>,
) {
  if (!ports.permitted()) return null;
  try {
    const initial = workspaceSchema.safeParse(await ports.workspace());
    if (!initial.success || !ports.permitted()) return null;
    const workspace = pinWorkspace(initial.data);
    const same = async () => {
      if (!ports.permitted()) return false;
      const observed = workspaceSchema.safeParse(await ports.workspace());
      return observed.success && pinWorkspace(observed.data) === workspace && ports.permitted();
    };
    const request = async () => parse(await ports.read(initial.data.organizationId, entryOnly, cursor));
    const first = await request();
    if (!first || !ports.permitted() || !(Date.parse(first.expiresAt) > Date.now())) return null;
    if (beforeFinal) await beforeFinal();
    if (!await same()) return null;
    const latest = await request();
    if (!latest || JSON.stringify(first) !== JSON.stringify(latest) || !await same()) return null;
    const deadline = Date.parse(latest.expiresAt);
    return deadline > Date.now() && ports.permitted() ? { workspace, deadline, latest } : null;
  } catch { return null; }
}

export async function readCloseInboxEntry(ports: CloseInboxPorts, beforeFinal?: () => Promise<unknown>) {
  const value = await verifiedRead(ports, raw => admission.safeParse(raw).data, true, undefined, beforeFinal);
  return value ? { workspace: value.workspace, available: true as const, deadline: value.deadline } : null;
}

export async function readCloseInbox(ports: CloseInboxPorts, query: unknown) {
  const empty = z.strictObject({}).safeParse(query).success;
  const cursor = empty ? undefined : cursorSchema.safeParse(query).data;
  if (!empty && !cursor) return null;
  const value = await verifiedRead(ports, raw => list.safeParse(raw).data, false, cursor);
  if (!value) return null;
  const { items, hasMore } = value.latest;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(new Date());
  if ((!cursor && !items.length) || (hasMore && items.length !== 20) ||
      new Set(items.map(v => v.lane + v.caseId)).size !== items.length ||
      items.some(v => (v.caseId === cursor?.after && v.lane === cursor.lane) ||
        !(Date.parse(v.expiresAt) >= value.deadline) || v.target < '1000-01-01' ||
        (v.lane === 'nonwork' ? v.target >= today :
          !v.target.endsWith('-01') || v.target.slice(0, 7) >= today.slice(0, 7)))) return null;
  const last = items.at(-1);
  return {
    items,
    next: hasMore && last ? closeInboxPath + '?after=' + last.caseId + '&lane=' + last.lane : null,
  };
}
