// Shared by the Node runtime and the standalone operator tools. Only chunk
// storage is encoded; the manifest and all hash input inside each row stay JSON.
import { gzipSync, gunzipSync } from 'node:zlib';

export const ARCHIVE_OBJECT_MAX_BYTES = 1024 * 1024;
export const GZIP_CHUNK_SUFFIX = '.json.gz';

/** @param {string} prefix @param {{ name: string, digest: string }} ref */
export function isArchiveChunkName(prefix, ref) {
  const base = `${prefix}chunks/${ref.digest}`;
  return ref.name === `${base}.json` || ref.name === `${base}${GZIP_CHUNK_SUFFIX}`;
}

/** @param {Buffer} bytes @param {boolean} tryGzip */
export function encodeArchiveChunkBytes(bytes, tryGzip) {
  // Compression does not permit a greater decoded page/object limit.
  if (bytes.length > ARCHIVE_OBJECT_MAX_BYTES) throw new Error('audit_chunk_size');
  if (tryGzip) {
    const compressed = gzipSync(bytes, { level: 6 });
    if (compressed.length < bytes.length) return { bytes: compressed, suffix: GZIP_CHUNK_SUFFIX };
  }
  return { bytes, suffix: '.json' };
}

/** Call only after verifying the stored receipt (generation, size and digest). @param {string} name @param {Buffer} bytes */
export function decodeArchiveChunkBytes(name, bytes) {
  if (bytes.length > ARCHIVE_OBJECT_MAX_BYTES) throw new Error('audit_chunk_size');
  if (name.endsWith(GZIP_CHUNK_SUFFIX)) {
    // maxOutputLength also bounds concatenated gzip members, before JSON parse.
    return gunzipSync(bytes, { maxOutputLength: ARCHIVE_OBJECT_MAX_BYTES });
  }
  if (!name.endsWith('.json')) throw new Error('audit_chunk_encoding');
  return bytes;
}
