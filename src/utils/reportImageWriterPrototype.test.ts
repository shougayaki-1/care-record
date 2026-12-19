import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  reconcileAuthorizedReportImage,
  writeAuthorizedReportImage,
  type ImageWriteIntent,
  type ImageWriterPrototypePorts,
} from './reportImageWriterPrototype';

const binding = {
  reservationId: '00000000-0000-4000-8000-000000000010',
  organizationId: '00000000-0000-4000-8000-000000000011',
  reportId: '00000000-0000-4000-8000-000000000012',
  actorId: '00000000-0000-4000-8000-000000000014',
  actorSessionId: '00000000-0000-4000-8000-000000000015',
  writerGrantId: '00000000-0000-4000-8000-000000000016',
};
const imageId = '00000000-0000-4000-8000-000000000013';
const { reservationId } = binding;
type PortVerification = Awaited<ReturnType<ImageWriterPrototypePorts['verifyStoredObject']>>;
type ObjectProof = Extract<PortVerification, { algorithm: 'sha256' }>;

async function fixture(background = 'orange'): Promise<File> {
  const image = await sharp({ create: { width: 12, height: 8, channels: 3, background } }).png().toBuffer();
  return new File([new Uint8Array(image)], 'synthetic.png', { type: 'image/png' });
}

function inMemoryPorts() {
  let state: Awaited<ReturnType<ImageWriterPrototypePorts['lookupAuthorized']>> = { kind: 'reserved', binding };
  const authority = {
    bound: { ...binding }, sessionActive: true, canEdit: true, reportApproved: false, reportDeleted: false,
    reservationRevoked: false, grantRevoked: false, now: 1, reservationExpires: 10, grantExpires: 20,
  };
  const permitted = (target: ImageWriteIntent['binding']) => (
    (Object.keys(binding) as (keyof typeof binding)[]).every(key => target[key] === authority.bound[key])
    && authority.sessionActive && authority.canEdit && !authority.reportApproved && !authority.reportDeleted
    && !authority.reservationRevoked && !authority.grantRevoked
    && authority.now < authority.reservationExpires && authority.now < authority.grantExpires
  );
  const committedAudits: string[] = [];
  const visibleImages: string[] = [];
  const storedObjects = new Map<string, { intent: ImageWriteIntent; bytes: Buffer }>();
  const ports = {
    lookupAuthorized: vi.fn<ImageWriterPrototypePorts['lookupAuthorized']>(async requested => (
      requested === reservationId && permitted(binding) ? state : { kind: 'unavailable' }
    )),
    claim: vi.fn<ImageWriterPrototypePorts['claim']>(async intent => {
      if (!permitted(intent.binding)) return 'rejected';
      if (state.kind !== 'reserved') {
        return state.kind !== 'unavailable'
          && state.intent.object.sha256 === intent.object.sha256
          && state.intent.object.key === intent.object.key
          ? 'same_intent'
          : 'rejected';
      }
      state = { kind: 'pending', intent };
      return 'first_attempt';
    }),
    createObject: vi.fn<ImageWriterPrototypePorts['createObject']>(async (intent, processedBytes) => {
      if (!permitted(intent.binding)) throw new Error('fixture lease unavailable');
      if (storedObjects.has(intent.object.key)) throw new Error('fixture already present');
      storedObjects.set(intent.object.key, { intent, bytes: Buffer.from(processedBytes) });
    }),
    verifyStoredObject: vi.fn<ImageWriterPrototypePorts['verifyStoredObject']>(async ({ object }) => {
      const stored = storedObjects.get(object.key);
      if (!stored) return { kind: 'unconfirmed', reason: 'unavailable' };
      return {
        kind: 'scoped_readback',
        algorithm: 'sha256',
        object: {
          bucket: stored.intent.object.bucket,
          key: stored.intent.object.key,
          contentType: stored.intent.object.contentType,
          byteLength: stored.bytes.length,
          sha256: createHash('sha256').update(stored.bytes).digest('hex'),
        },
      };
    }),
    finalize: vi.fn<ImageWriterPrototypePorts['finalize']>(async (intent, proof) => {
      if (!permitted(intent.binding) || state.kind === 'reserved' || state.kind === 'unavailable'
        || state.intent.object.key !== intent.object.key
        || state.intent.object.sha256 !== intent.object.sha256
        || state.intent.object.sha256 !== proof.object.sha256) return null;
      if (state.kind === 'complete') return { imageId };
      state = { kind: 'complete', intent, imageId };
      visibleImages.push(imageId);
      committedAudits.push('synthetic audit');
      return { imageId };
    }),
  };
  return { ports, storedObjects, committedAudits, visibleImages, authority };
}

function arrangeIndependentExpiry(
  authority: ReturnType<typeof inMemoryPorts>['authority'], expiring: 'reservation' | 'grant',
) {
  const expired = expiring === 'reservation' ? 'reservationExpires' : 'grantExpires';
  const stillActive = expiring === 'reservation' ? 'grantExpires' : 'reservationExpires';
  authority[expired] = 10;
  authority[stillActive] = 20;
  let previousNow: number | undefined;
  return {
    advance() {
      previousNow = authority.now;
      authority.now = authority[expired];
    },
    expectOnlyOneExpired() {
      // Assert outside the port callback; the writer intentionally catches port errors.
      expect(previousNow).toBe(1);
      expect(previousNow!).toBeLessThan(authority[expired]);
      expect(previousNow!).toBeLessThan(authority[stillActive]);
      expect(authority.now).toBeGreaterThanOrEqual(authority[expired]);
      expect(authority.now).toBeLessThan(authority[stillActive]);
    },
  };
}

beforeEach(() => {
  vi.stubEnv('MALWARE_SCAN_URL', '');
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('offline fixture disallows all network'); }));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('offline report image writer prototype', () => {
  it('uses the real decoder and only creates the exact bound WebP, with stored bytes attested before finalization', async () => {
    const { ports, storedObjects, committedAudits } = inMemoryPorts();
    const original = await fixture();
    await expect(writeAuthorizedReportImage(ports, reservationId, original)).resolves.toEqual({
      kind: 'complete', imageId,
    });
    const storedFileKey = `${binding.organizationId}/${binding.reportId}/${reservationId}.webp`;
    const object = storedObjects.get(storedFileKey)!;
    expect((await sharp(object.bytes).metadata()).format).toBe('webp');
    expect(object.bytes).not.toEqual(Buffer.from(await original.arrayBuffer()));
    expect(ports.claim).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ binding }));
    expect(ports.createObject).toHaveBeenCalledOnce();
    expect(ports.verifyStoredObject).toHaveBeenCalledOnce();
    expect(ports.finalize).toHaveBeenCalledExactlyOnceWith(object.intent, {
      kind: 'scoped_readback', algorithm: 'sha256', object: object.intent.object,
    });
    expect(committedAudits).toHaveLength(1);
  });

  it('leaves a regular denied or expired reservation alone', async () => {
    const { ports } = inMemoryPorts();
    ports.lookupAuthorized.mockResolvedValue({ kind: 'unavailable' });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'rejected' });
    expect(ports.claim).not.toHaveBeenCalled();
    expect(ports.createObject).not.toHaveBeenCalled();
    expect(ports.finalize).not.toHaveBeenCalled();
  });

  it.each(['reservation expires', 'grant expires', 'edit privilege lost', 'session changes', 'report changes', 'report approved', 'writer grant revoked'] as const)(
    'rechecks authorization inside the claim after lookup (%s) and creates nothing', async change => {
      const { ports, authority, visibleImages, committedAudits } = inMemoryPorts();
      const expireOne = change === 'reservation expires' || change === 'grant expires'
        ? arrangeIndependentExpiry(authority, change === 'reservation expires' ? 'reservation' : 'grant')
        : undefined;
      const actualClaim = ports.claim.getMockImplementation()!;
      ports.claim.mockImplementationOnce(async intent => {
        expect(intent.object.contentType).toBe('image/webp'); // The real decode is already complete.
        expireOne?.advance();
        if (change === 'edit privilege lost') authority.canEdit = false;
        if (change === 'session changes') authority.bound.actorSessionId = '00000000-0000-4000-8000-000000000019';
        if (change === 'report changes') authority.bound.reportId = '00000000-0000-4000-8000-000000000020';
        if (change === 'report approved') authority.reportApproved = true;
        if (change === 'writer grant revoked') authority.grantRevoked = true;
        return actualClaim(intent);
      });
      await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'rejected' });
      expireOne?.expectOnlyOneExpired();
      expect(ports.lookupAuthorized).toHaveBeenCalledOnce();
      expect(ports.claim).toHaveBeenCalledOnce();
      expect(ports.createObject).not.toHaveBeenCalled();
      expect(ports.verifyStoredObject).not.toHaveBeenCalled();
      expect(ports.finalize).not.toHaveBeenCalled();
      expect(visibleImages).toEqual([]);
      expect(committedAudits).toEqual([]);
    },
  );

  it('does not prepare an empty image or call a scanner from the offline prototype', async () => {
    const { ports } = inMemoryPorts();
    await expect(writeAuthorizedReportImage(ports, reservationId, new File([], 'synthetic.png', { type: 'image/png' })))
      .resolves.toEqual({ kind: 'rejected' });
    vi.stubEnv('MALWARE_SCAN_URL', 'https://example.invalid/never-call');
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'rejected' });
    expect(ports.claim).not.toHaveBeenCalled();
    expect(ports.createObject).not.toHaveBeenCalled();
    expect(ports.finalize).not.toHaveBeenCalled();
  });

  it('holds a reservation without creating an object if the durable claim response is lost', async () => {
    const { ports } = inMemoryPorts();
    const realClaim = ports.claim.getMockImplementation()!;
    ports.claim.mockImplementationOnce(async value => {
      await realClaim(value);
      throw new Error('fixture claim reply lost');
    });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
    await expect(reconcileAuthorizedReportImage(ports, reservationId)).resolves.toEqual({ kind: 'pending' });
    expect(ports.claim).toHaveBeenCalledOnce();
    expect(ports.createObject).not.toHaveBeenCalled();
    expect(ports.finalize).not.toHaveBeenCalled();
  });

  it('recovers a lost create response with no resend and quietly replays the committed outcome', async () => {
    const { ports, committedAudits } = inMemoryPorts();
    const realCreate = ports.createObject.getMockImplementation()!;
    ports.createObject.mockImplementationOnce(async (intent, bytes) => {
      await realCreate(intent, bytes);
      throw new Error('fixture create reply lost');
    });
    ports.verifyStoredObject.mockResolvedValueOnce({ kind: 'unconfirmed', reason: 'unavailable' });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
    await expect(reconcileAuthorizedReportImage(ports, reservationId)).resolves.toEqual({ kind: 'complete', imageId });
    await expect(reconcileAuthorizedReportImage(ports, reservationId)).resolves.toEqual({ kind: 'complete', imageId });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'complete', imageId });
    expect(ports.createObject).toHaveBeenCalledOnce();
    expect(ports.finalize).toHaveBeenCalledOnce();
    expect(committedAudits).toHaveLength(1);
  });

  it('does not publish metadata if a normal storage verification finds bytes with a differing digest', async () => {
    const { ports, committedAudits } = inMemoryPorts();
    const realVerify = ports.verifyStoredObject.getMockImplementation()!;
    ports.verifyStoredObject.mockImplementationOnce(async intent => {
      const proof = (await realVerify(intent)) as ObjectProof;
      return { ...proof, object: { ...proof.object, sha256: '1'.repeat(64) } };
    });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
    expect(ports.createObject).toHaveBeenCalledOnce();
    expect(ports.finalize).not.toHaveBeenCalled();
    expect(committedAudits).toHaveLength(0);
  });

  it.each(['reservation revoked', 'reservation expires', 'grant expires', 'actor changes', 'report approved', 'edit privilege lost'] as const)(
    'retains the stored object but publishes no attachment or audit when authorization changes at finalize (%s)', async change => {
      const { ports, authority, storedObjects, visibleImages, committedAudits } = inMemoryPorts();
      const expireOne = change === 'reservation expires' || change === 'grant expires'
        ? arrangeIndependentExpiry(authority, change === 'reservation expires' ? 'reservation' : 'grant')
        : undefined;
      const actualFinalize = ports.finalize.getMockImplementation()!;
      ports.finalize.mockImplementationOnce(async (intent, proof) => {
        if (change === 'reservation revoked') authority.reservationRevoked = true;
        expireOne?.advance();
        if (change === 'actor changes') authority.bound.actorId = '00000000-0000-4000-8000-000000000018';
        if (change === 'report approved') authority.reportApproved = true;
        if (change === 'edit privilege lost') authority.canEdit = false;
        return actualFinalize(intent, proof);
      });
      await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
      expireOne?.expectOnlyOneExpired();
      expect(ports.createObject).toHaveBeenCalledOnce();
      expect(ports.verifyStoredObject).toHaveBeenCalledOnce();
      expect(ports.finalize).toHaveBeenCalledOnce();
      expect(storedObjects.size).toBe(1);
      expect(visibleImages).toEqual([]);
      expect(committedAudits).toEqual([]);
    },
  );

  it('accepts the simulated trusted provider SHA-256 response for the exact object', async () => {
    const { ports, visibleImages, committedAudits } = inMemoryPorts();
    const actualVerify = ports.verifyStoredObject.getMockImplementation()!;
    ports.verifyStoredObject.mockImplementationOnce(async intent => {
      const proof = (await actualVerify(intent)) as ObjectProof;
      return { ...proof, kind: 'provider_checksum' };
    });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'complete', imageId });
    expect(ports.finalize).toHaveBeenCalledWith(expect.any(Object), expect.objectContaining({ kind: 'provider_checksum' }));
    expect(visibleImages).toEqual([imageId]);
    expect(committedAudits).toHaveLength(1);
  });

  it.each(['request_echo', 'caller_metadata', 'unsupported_checksum'] as const)(
    'never confirms storage using %s as proof even for a matching declared object', async reason => {
      const { ports, visibleImages, committedAudits } = inMemoryPorts();
      ports.verifyStoredObject.mockImplementationOnce(async intent => {
        const untrusted = { kind: 'unconfirmed', reason, algorithm: 'sha256', object: intent.object } as const;
        return untrusted;
      });
      await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
      expect(ports.createObject).toHaveBeenCalledOnce();
      expect(ports.finalize).not.toHaveBeenCalled();
      expect(visibleImages).toEqual([]);
      expect(committedAudits).toEqual([]);
    },
  );

  it.each(['weak_algorithm', 'malformed_length', 'missing_digest'] as const)(
    'rejects %s at the adapter response schema boundary before finalize', async problem => {
      const { ports, visibleImages, committedAudits } = inMemoryPorts();
      const actualVerify = ports.verifyStoredObject.getMockImplementation()!;
      ports.verifyStoredObject.mockImplementationOnce(async intent => {
        const proof = (await actualVerify(intent)) as ObjectProof;
        const reply: unknown = problem === 'weak_algorithm'
          ? { ...proof, algorithm: 'md5' }
          : { ...proof, object: { ...proof.object, ...(problem === 'malformed_length'
            ? { byteLength: String(proof.object.byteLength) }
            : { sha256: undefined }) } };
        return reply as PortVerification;
      });
      await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
      expect(ports.finalize).not.toHaveBeenCalled();
      expect(visibleImages).toEqual([]);
      expect(committedAudits).toEqual([]);
    },
  );

  it('allows a single create and one committed audit for two normal attempts with the same reservation', async () => {
    const { ports, committedAudits } = inMemoryPorts();
    const image = await fixture();
    const outcomes = await Promise.all([
      writeAuthorizedReportImage(ports, reservationId, image),
      writeAuthorizedReportImage(ports, reservationId, image),
    ]);
    expect(outcomes).toContainEqual({ kind: 'complete', imageId });
    expect(outcomes.every(outcome => outcome.kind !== 'rejected')).toBe(true);
    expect(ports.createObject).toHaveBeenCalledOnce();
    expect(committedAudits).toHaveLength(1);
  });

  it('does not resend an unconfirmed write or treat a different ordinary file as the same intent', async () => {
    const { ports, committedAudits } = inMemoryPorts();
    ports.createObject.mockRejectedValueOnce(new Error('fixture writer unavailable'));
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture('blue'))).resolves.toEqual({ kind: 'rejected' });
    await expect(reconcileAuthorizedReportImage(ports, reservationId)).resolves.toEqual({ kind: 'pending' });
    expect(ports.createObject).toHaveBeenCalledOnce();
    expect(ports.finalize).not.toHaveBeenCalled();
    expect(committedAudits).toHaveLength(0);
  });

  it('replays an accepted finalization after a lost response without another write or audit', async () => {
    const { ports, committedAudits } = inMemoryPorts();
    const realFinalize = ports.finalize.getMockImplementation()!;
    ports.finalize.mockImplementationOnce(async (...args) => {
      await realFinalize(...args);
      throw new Error('fixture finalizer reply lost');
    });
    await expect(writeAuthorizedReportImage(ports, reservationId, await fixture())).resolves.toEqual({ kind: 'pending' });
    await expect(reconcileAuthorizedReportImage(ports, reservationId)).resolves.toEqual({ kind: 'complete', imageId });
    expect(ports.createObject).toHaveBeenCalledOnce();
    expect(ports.finalize).toHaveBeenCalledOnce();
    expect(committedAudits).toHaveLength(1);
  });
});
