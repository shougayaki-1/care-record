import { z } from 'zod';
import { cursorSchema, digest, encode, sha256 } from './contracts';

export const stagingAuditPagePath = '/api/internal/staging-audit-page';
export const stagingAuditRequestLimit = 4096;
const scope = /^(global|org:[0-9a-f-]{36})$/;

export const stagingAuditPageRequest = z.strictObject({
  run: z.uuid(),
  controlContext: digest,
  cursor: cursorSchema.refine(cursor => cursor === null || scope.test(cursor[1]) && cursor[2].length <= 19),
});

export function approvedVercelOrigin(value: string) {
  return /^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(value);
}

export function stagingPageAudience(origin: string, run: string, controlContext: string) {
  return `${origin}${stagingAuditPagePath}/${run}/${controlContext}`;
}

export function archivePositionsDigest(positions: Record<string, string>) {
  const entries = Object.entries(positions).sort(([left],[right]) => left < right ? -1 : left > right ? 1 : 0);
  return sha256(encode(entries));
}
