import { afterEach, describe, expect, it, vi } from 'vitest';
import { encode, sha256 } from '@/utils/auditArchive/contracts';
import { createScheduledGcsReceiptReadback } from './scheduledGcsReceiptReadback';

vi.mock('@/utils/gcs/upload', () => ({
  getStorage() { throw new Error('an implicit credential lookup is forbidden'); },
}));

const environment = 'staging';
const cutoverId = '15200000-0000-4000-8000-000000000001';
const runId = '5678';
const attempt = '2';
const bucket = 'synthetic-staging-audit';
const issuerPrincipal = 'writer@synthetic-staging.iam.gserviceaccount.com';
const readerPrincipal = 'reader@synthetic-staging.iam.gserviceaccount.com';
const name = `verification/${environment}/runs/${runId}/${attempt}.json`;
const receiptBytes = Buffer.from('synthetic receipt');
const generation = '90071992547409931';
const ref = { name, generation, size: String(receiptBytes.length), digest: sha256(receiptBytes) };
const createdAt = '2026-12-22T00:20:00Z';
const evidence = {
  environment, cutoverId, runId, attempt, bucket, issuerPrincipal,
  schema: 'audit-gcs-fresh-create-evidence:1', provider: 'gcs',
  request: { method: 'POST', ifGenerationMatch: '0', object: name },
  response: { status: 201, createdAt, ref },
};
const proof = encode(evidence);
const approval = { environment, cutoverId, runId, attempt, bucket, issuerPrincipal, readerPrincipal,
  approvedCreateEvidenceDigest: sha256(proof) };
const signal = () => new AbortController().signal;
function authorities(bytes: Buffer | null = proof) {
  const authorizeRead = vi.fn(async () => ({}));
  return {
    readApprovedCreateEvidence: vi.fn(async () => bytes),
    openAttestedReader: vi.fn(async () => ({ effectivePrincipal: readerPrincipal, bucket, authorizeRead })),
    authorizeRead,
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('independent scheduled GCS receipt readback adapter', () => {
  it('uses a separately pinned authenticated exchange for a confirmed create, without reading or creating an object', async () => {
    const auth = authorities();
    const network = vi.fn(async () => { throw new Error('unexpected traffic'); });
    vi.stubGlobal('fetch', network);
    const ports = createScheduledGcsReceiptReadback(approval, auth);
    await expect(ports.verifyFreshCreation(ref, signal())).resolves.toEqual({
      provider: 'gcs', disposition: 'created', ifGenerationMatch: '0', responseStatus: 201,
      bucket, issuerPrincipal, createdAt, ref,
    });
    expect(auth.openAttestedReader).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it('does not promote absent, unknown, different, oversized or unconfirmed creation evidence', async () => {
    const auth = authorities();
    await expect(createScheduledGcsReceiptReadback(approval, auth).verifyFreshCreation({
      ...ref, name: `verification/staging/runs/${runId}/3.json`,
    }, signal())).rejects.toMatchObject({ category: 'mismatch' });
    expect(auth.readApprovedCreateEvidence).not.toHaveBeenCalled();
    await expect(createScheduledGcsReceiptReadback(approval, authorities(null)).verifyFreshCreation(ref, signal()))
      .rejects.toMatchObject({ category: 'incomplete' });
    const invalidEvidence = [
      encode({ ...evidence, response: { ...evidence.response, status: 412 } }),
      encode({ ...evidence, request: { ...evidence.request, method: 'GET' } }),
      encode({ ...evidence, response: { ...evidence.response, ref: { ...ref, generation: '10' } } }),
      encode({ ...evidence, issuerPrincipal: readerPrincipal }),
      Buffer.alloc(16 * 1024 + 1),
    ];
    for (const b of invalidEvidence) {
      const ports = createScheduledGcsReceiptReadback({ ...approval, approvedCreateEvidenceDigest: sha256(b) }, authorities(b));
      await expect(ports.verifyFreshCreation(ref, signal())).rejects.toMatchObject({ category: 'mismatch' });
    }
    await expect(createScheduledGcsReceiptReadback({ ...approval, approvedCreateEvidenceDigest: '0'.repeat(64) }, auth)
      .verifyFreshCreation(ref, signal())).rejects.toMatchObject({ category: 'mismatch' });
  });

  it('reads the same scope through the actual GCS JSON client, with exact generation and no upload capability', async () => {
    const manifestPrefix = `archive/${environment}/${cutoverId}/manifests/`;
    const network = vi.fn(async (input: URL, init: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe('https://storage.googleapis.com');
      expect(url.pathname.startsWith(`/storage/v1/b/${bucket}/o`)).toBe(true);
      expect(init.method ?? 'GET').toBe('GET');
      expect(init.redirect).toBe('error');
      if (url.searchParams.get('prefix') === manifestPrefix) {
        return Response.json({ items: [{ name: `${manifestPrefix}1.json` }] });
      }
      expect(url.pathname.split('/').at(-1)).toBe(encodeURIComponent(name));
      expect(url.searchParams.get('generation')).toBe(generation);
      return url.searchParams.get('alt') === 'media'
        ? new Response(receiptBytes)
        : Response.json({ generation, size: ref.size });
    });
    vi.stubGlobal('fetch', network);
    const auth = authorities();
    const ports = createScheduledGcsReceiptReadback(approval, auth);
    const handshake = new AbortController();
    const reader = await ports.connectIndependentReader(handshake.signal);
    handshake.abort(); // the completed connector helper releases its own signal
    expect(reader.principal).toBe(readerPrincipal);
    expect(reader.archive).not.toHaveProperty('create');
    expect(reader.receipts).not.toHaveProperty('create');
    expect(reader.receipts).not.toHaveProperty('list');
    await expect(reader.receipts.read(name, generation, signal())).resolves.toEqual({ bytes: receiptBytes, ref });
    await expect(reader.archive.list(manifestPrefix, undefined, signal())).resolves.toMatchObject({ names: [`${manifestPrefix}1.json`] });
    expect(() => reader.archive.read(`archive/${environment}/another-cutover/manifests/1.json`)).toThrow('mismatch');
    expect(() => reader.archive.read(`control/${environment}/../other/control.json`)).toThrow('mismatch');
    expect(() => reader.receipts.read('verification/production/runs/5678/2.json')).toThrow('mismatch');
    expect(() => reader.receipts.read('verification/staging/runs/5678/3.json')).toThrow('mismatch');
    expect(network).toHaveBeenCalledTimes(3);
  });

  it('refuses the issuer as reader, an unconfirmed reader or mismatched bucket before I/O', async () => {
    const network = vi.fn();
    vi.stubGlobal('fetch', network);
    expect(() => createScheduledGcsReceiptReadback({ ...approval, readerPrincipal: issuerPrincipal }, authorities()))
      .toThrow('not_configured');
    for (const observed of [
      { effectivePrincipal: issuerPrincipal, bucket },
      { effectivePrincipal: readerPrincipal, bucket: 'another-staging-audit' },
    ]) {
      const auth = authorities();
      const ports = createScheduledGcsReceiptReadback(approval, {
        ...auth, async openAttestedReader() { return { ...observed, authorizeRead: auth.authorizeRead }; },
      });
      await expect(ports.connectIndependentReader(signal())).rejects.toMatchObject({ category: 'mismatch' });
      expect(auth.authorizeRead).not.toHaveBeenCalled();
    }
    expect(network).not.toHaveBeenCalled();
  });
});
