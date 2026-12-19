import 'server-only';
import { z } from 'zod';
import { boundedBody } from './gcs';
import { ArchiveFailure, digest, pageSchema, requireActive, requireCondition, type Source } from './contracts';
import { archivePositionsDigest, approvedVercelOrigin, stagingAuditPagePath, stagingPageAudience } from './stagingPageContract';

type FrozenPin = {
  origin: string;
  run: string;
  controlContext: string;
  positionsDigest: string;
  includeV1: boolean;
  expires: number;
};

/** Archive writer transport for an operator-frozen Staging snapshot. The
 * publisher retains its create-only GCS receipts. DB cache and success-event
 * mutation are deliberately omitted for the protected manual entry. */
export function createStagingFrozenSource(pin: FrozenPin, getWriterIdToken: (audience: string, signal: AbortSignal) => Promise<string>,
  send = fetch): Source {
  requireCondition(approvedVercelOrigin(pin.origin) && z.uuid().safeParse(pin.run).success
    && digest.safeParse(pin.controlContext).success && digest.safeParse(pin.positionsDigest).success);
  const endpoint = new URL(stagingAuditPagePath,pin.origin);
  const audience = stagingPageAudience(pin.origin,pin.run,pin.controlContext);
  let adopted = false;
  function checkExpiry() {
    if (!(Date.now() < pin.expires)) throw new ArchiveFailure('incomplete');
  }

  return {
    async begin(positions, includeV1, signal) {
      requireActive(signal);
      checkExpiry();
      requireCondition(!adopted && includeV1 === pin.includeV1 && archivePositionsDigest(positions) === pin.positionsDigest);
      adopted = true;
      return pin.run;
    },
    async page(run, cursor, parent) {
      requireCondition(adopted && run === pin.run);
      requireActive(parent);
      const remaining = pin.expires-Date.now();
      if (!(remaining > 0)) throw new ArchiveFailure('incomplete');
      const timeout = AbortSignal.timeout(Math.min(10_000,remaining));
      const signal = parent ? AbortSignal.any([parent,timeout]) : timeout;
      const token = await getWriterIdToken(audience,signal);
      requireActive(signal);
      checkExpiry();
      requireCondition(token.length <= 16*1024 && /^[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+$/.test(token));
      const response = await send(endpoint,{
        method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},
        body:JSON.stringify({run,controlContext:pin.controlContext,cursor}),signal,redirect:'error',cache:'no-store',
      });
      if (!response.ok || response.redirected || !response.headers.get('cache-control')?.includes('no-store')) throw new ArchiveFailure('unavailable');
      const bytes = await boundedBody(response);
      requireActive(signal);
      checkExpiry();
      return pageSchema.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
    },
    async cache() { checkExpiry(); },
    async record() { checkExpiry(); },
  };
}
