import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import {
  ARCHIVE_OBJECT_MAX_BYTES, decodeArchiveChunkBytes, encodeArchiveChunkBytes, isArchiveChunkName,
} from '../../src/utils/auditArchive/chunk-codec.mjs';
import { exactChunk } from './cutover-control.mjs';
import { sha256 } from './cutover-inventory.mjs';

test('chunk encoding is lossless, deterministic, and only compresses if it saves bytes', () => {
  const plain = Buffer.from(JSON.stringify({ schema: 'audit-chunk:1', items: ['日本語\n'.repeat(400)] }));
  const saved = encodeArchiveChunkBytes(plain, true);
  assert.equal(saved.suffix, '.json.gz');
  assert.ok(saved.bytes.length < plain.length);
  assert.deepEqual(saved, encodeArchiveChunkBytes(plain, true));
  assert.deepEqual(decodeArchiveChunkBytes(`fixture${saved.suffix}`, saved.bytes), plain);
  assert.deepEqual(encodeArchiveChunkBytes(plain, false), { suffix: '.json', bytes: plain });
  const minimum = Buffer.from('{}');
  assert.deepEqual(encodeArchiveChunkBytes(minimum, true), { suffix: '.json', bytes: minimum });
  const tooLong = Buffer.alloc(ARCHIVE_OBJECT_MAX_BYTES + 1, 32);
  assert.throws(() => encodeArchiveChunkBytes(tooLong, true));
  assert.throws(() => decodeArchiveChunkBytes('fixture.json', tooLong));
});

test('rejects bad and oversized decoded gzip before JSON parsing', () => {
  const plain = Buffer.from('{}');
  const valid = gzipSync(plain);
  const corrupt = Buffer.from(valid);
  corrupt[corrupt.length - 8] ^= 1; // checksum bytes of an otherwise small fixture
  assert.throws(() => decodeArchiveChunkBytes('fixture.json.gz', corrupt));
  assert.throws(() => decodeArchiveChunkBytes('fixture.json.gz', valid.subarray(0, valid.length - 1)));
  assert.throws(() => decodeArchiveChunkBytes('fixture.json.gz', plain));
  assert.throws(() => decodeArchiveChunkBytes('fixture.unknown', valid));
  const atLimit = Buffer.alloc(ARCHIVE_OBJECT_MAX_BYTES, 32);
  assert.equal(decodeArchiveChunkBytes('fixture.json.gz', gzipSync(atLimit)).length, atLimit.length);
  assert.throws(() => decodeArchiveChunkBytes('fixture.json.gz', gzipSync(Buffer.concat([atLimit, plain]))));
  assert.throws(() => decodeArchiveChunkBytes('fixture.json.gz', Buffer.concat([gzipSync(atLimit), valid])));
});

test('operator validates the stored-byte pin before decoding either chunk format', async () => {
  const prefix = 'archive/local/fixture/';
  const plain = Buffer.from('{"schema":"audit-chunk:1","items":[]}');
  for (const [suffix, bytes] of [['.json', plain], ['.json.gz', gzipSync(plain)]]) {
    const ref = { name: `${prefix}chunks/${sha256(bytes)}${suffix}`, digest: sha256(bytes),
      size: String(bytes.length), generation: '9007199254740993' };
    const store = { read: async (name, generation) => name === ref.name && generation === ref.generation ? { ref, bytes } : null };
    assert.equal(isArchiveChunkName(prefix, ref), true);
    assert.deepEqual(await exactChunk(store, prefix, ref), { schema: 'audit-chunk:1', items: [] });
    await assert.rejects(exactChunk(store, prefix, { ...ref, generation: '9007199254740994' }));
    await assert.rejects(exactChunk(store, prefix, { ...ref, size: String(bytes.length + 1) }));
    await assert.rejects(exactChunk(store, 'archive/staging/fixture/', ref));
    await assert.rejects(exactChunk({ read: async () => ({ ref, bytes: Buffer.alloc(bytes.length) }) }, prefix, ref));
  }
});
