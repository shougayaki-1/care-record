import 'server-only';
import type { ArchiveDeadline } from './contracts';
import { getStorage } from '@/utils/gcs/upload';
import { GZIP_CHUNK_SUFFIX } from './chunk-codec.mjs';
import { ArchiveFailure, MAX_BYTES, decimal, requireActive, sha256, type Store, type ObjectRef } from './contracts';

// The installed storage SDK coerces File({generation: string}) to Number.
// Use authenticated JSON API requests to preserve the decimal generation verbatim.
export async function boundedBody(response: Response): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw new ArchiveFailure('unavailable');
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > MAX_BYTES) throw new ArchiveFailure('unavailable');
      parts.push(part.value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(parts);
}
type ArchiveAuth = (url: URL, signal?: AbortSignal) => Promise<HeadersInit>;
type ArchiveStorageAuth = { authClient: { getRequestHeaders(url: string): Promise<HeadersInit> } };

export function createArchiveStore(bucket: string, writablePrefix: string | null, storage: ArchiveStorageAuth | ArchiveAuth = getStorage(), deadline?: ArchiveDeadline): Store {
  async function request(url: URL, init?: RequestInit, signal?: AbortSignal) {
    signal = deadline?.(signal) ?? signal;
    requireActive(signal);
    const auth = typeof storage === 'function' ? await storage(url, signal) : await storage.authClient.getRequestHeaders(url.toString());
    // The SDK header lookup cannot accept a signal, so check again before I/O.
    requireActive(signal);
    const headers = new Headers(init?.headers);
    new Headers(auth).forEach((value, key) => headers.set(key, value));
    const timeout = AbortSignal.timeout(10_000);
    return fetch(url, { ...init, headers, cache: 'no-store', redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  }
  async function read(name: string, generation?: string, signal?: AbortSignal) {
    const url = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(name)}`);
    if (generation) url.searchParams.set('generation', decimal.parse(generation));
    const metadata = await request(url, undefined, signal);
    requireActive(signal);
    if (metadata.status === 404) return null;
    if (!metadata.ok) throw new ArchiveFailure('unavailable');
    const meta = JSON.parse((await boundedBody(metadata)).toString()) as Record<string, unknown>;
    // Gzip is an opaque stored format, not HTTP transfer encoding. GCS or
    // fetch could otherwise transparently decode it before receipt verification.
    const storedGzip = name.endsWith(GZIP_CHUNK_SUFFIX);
    if (storedGzip && (meta.contentType !== 'application/gzip' || meta.contentEncoding !== undefined)) {
      throw new ArchiveFailure('mismatch');
    }
    const exactGeneration = decimal.parse(meta.generation);
    const size = decimal.parse(meta.size);
    if ((generation && generation !== exactGeneration) || BigInt(size) > BigInt(MAX_BYTES)) throw new ArchiveFailure('mismatch');
    url.searchParams.set('generation', exactGeneration);
    url.searchParams.set('alt', 'media');
    const content = await request(url, storedGzip ? { headers: { 'Accept-Encoding': 'identity' } } : undefined, signal);
    if (!content.ok) throw new ArchiveFailure('unavailable');
    if (storedGzip && content.headers.has('content-encoding')) throw new ArchiveFailure('mismatch');
    const bytes = await boundedBody(content);
    requireActive(signal);
    if (BigInt(bytes.length) !== BigInt(size)) throw new ArchiveFailure('mismatch');
    const ref: ObjectRef = { name, generation: exactGeneration, size, digest: sha256(bytes) };
    return { bytes, ref };
  }
  return {
    async list(prefix, cursor, signal) {
      const url = new URL(`https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o`);
      url.searchParams.set('prefix', prefix);
      url.searchParams.set('maxResults', '1000');
      url.searchParams.set('fields', 'items(name),nextPageToken');
      if (cursor) url.searchParams.set('pageToken', cursor);
      const response = await request(url, undefined, signal);
      if (!response.ok) throw new ArchiveFailure('unavailable');
      const body = JSON.parse((await boundedBody(response)).toString()) as { items?: { name: string }[]; nextPageToken?: string };
      if ((body.items && !Array.isArray(body.items)) || (body.nextPageToken && typeof body.nextPageToken !== 'string')) throw new ArchiveFailure('mismatch');
      const names = (body.items ?? []).map(item => item.name);
      if (names.some(name => typeof name !== 'string' || !name.startsWith(prefix))) throw new ArchiveFailure('mismatch');
      return { names, cursor: body.nextPageToken };
    },
    read,
    async create(name, bytes, signal) {
      requireActive(signal);
      if (writablePrefix === null || !name.startsWith(writablePrefix) || bytes.length > MAX_BYTES) throw new ArchiveFailure('mismatch');
      const url = new URL(`https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o`);
      url.searchParams.set('uploadType', 'media');
      url.searchParams.set('name', name);
      url.searchParams.set('ifGenerationMatch', '0');
      try {
        const contentType = name.endsWith(GZIP_CHUNK_SUFFIX) ? 'application/gzip' : 'application/json';
        const response = await request(url, { method: 'POST', headers: { 'Content-Type': contentType }, body: new Uint8Array(bytes) }, signal);
        // 412 is a competing publisher or retry, never permission to overwrite.
        if (!response.ok && response.status !== 412) throw new ArchiveFailure('unavailable');
        await boundedBody(response);
      } catch {
        // An ambiguous upload may have committed. Reconcile only with an active budget.
      }
      requireActive(signal);
      const saved = await read(name, undefined, signal);
      requireActive(signal);
      if (!saved) throw new ArchiveFailure('unavailable');
      return saved;
    },
  };
}
