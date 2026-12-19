import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/utils/gcs/upload', () => ({ getStorage: () => ({ authClient: { getRequestHeaders: async () => ({ authorization: 'Bearer test-only' }) } }) }));
import { boundedBody, createArchiveStore } from './gcs';
import { MAX_BYTES, sha256 } from './contracts';

afterEach(() => vi.unstubAllGlobals());
describe('GCS create-only receipts', () => {
  it.each(['412', 'response_loss', 'success'])('reconciles %s and reads the exact generation as decimal text', async scenario => {
    const bytes = Buffer.from('immutable'); const generation = '90071992547409931234';
    const calls: { url: URL; init: RequestInit }[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
      const url = new URL(input); calls.push({ url, init });
      if (init.method === 'POST') {
        expect(url.searchParams.get('ifGenerationMatch')).toBe('0');
        expect(init.redirect).toBe('error');
        if (scenario === 'response_loss') throw new Error('lost response with private data');
        return new Response('{}', { status: scenario === '412' ? 412 : 200 });
      }
      if (url.searchParams.get('alt') === 'media') {
        expect(url.searchParams.get('generation')).toBe(generation);
        return new Response(bytes);
      }
      return Response.json({ generation, size: String(bytes.length) });
    }));
    const store = createArchiveStore('care-record-local-test-audit-worm', 'archive/local/');
    const saved = await store.create('archive/local/test/chunks/test.json', bytes);
    expect(saved.ref.generation).toBe(generation); expect(saved.ref.digest).toBe(sha256(bytes));
    expect(calls).toHaveLength(3);
  });
  it('writes and reads opaque gzip bytes without a content encoding', async () => {
    const bytes = gzipSync(Buffer.from('audit fixture'));
    const generation = '90071992547409931234';
    const name = 'archive/local/test/chunks/fixture.json.gz';
    const request = vi.fn(async (input: URL, init: RequestInit) => {
      const url = new URL(input);
      const headers = new Headers(init.headers);
      if (init.method === 'POST') {
        expect(url.searchParams.get('ifGenerationMatch')).toBe('0');
        expect(headers.get('content-type')).toBe('application/gzip');
        expect(headers.has('content-encoding')).toBe(false);
        expect(Buffer.from(init.body as Uint8Array)).toEqual(bytes);
        return new Response('{}');
      }
      if (url.searchParams.get('alt') === 'media') {
        expect(url.searchParams.get('generation')).toBe(generation);
        expect(headers.get('accept-encoding')).toBe('identity');
        return new Response(bytes);
      }
      return Response.json({ generation, size: String(bytes.length), contentType: 'application/gzip' });
    });
    vi.stubGlobal('fetch', request);
    const store = createArchiveStore('bucket', 'archive/local/');
    const saved = await store.create(name, bytes);
    expect(saved.bytes).toEqual(bytes);
    expect(saved.ref).toEqual({ name, generation, size: String(bytes.length), digest: sha256(bytes) });
    expect(request).toHaveBeenCalledTimes(3);
  });
  it('rejects mismatched MIME or transport encoding on a gzip chunk', async () => {
    const name = 'archive/local/test/chunks/fixture.json.gz';
    const meta = { generation: '7', size: '4', contentType: 'application/gzip' };
    const store = createArchiveStore('bucket', 'archive/local/');
    for (const bad of [{ ...meta, contentType: 'application/json' }, { ...meta, contentEncoding: 'gzip' }]) {
      const request = vi.fn(async () => Response.json(bad));
      vi.stubGlobal('fetch', request);
      await expect(store.read(name, '7')).rejects.toMatchObject({ category: 'mismatch' });
      expect(request).toHaveBeenCalledTimes(1);
    }
    vi.stubGlobal('fetch', vi.fn(async (input: URL) => input.searchParams.has('alt')
      ? new Response('body', { headers: { 'Content-Encoding': 'gzip' } }) : Response.json(meta)));
    await expect(store.read(name, '7')).rejects.toMatchObject({ category: 'mismatch' });
  });
  it('fails closed on IAM denial, oversized objects, and forbidden control writes', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    const store = createArchiveStore('bucket', 'archive/local/');
    await expect(store.create('archive/local/chunks/test.json', Buffer.from('test'))).rejects.toThrow();
    await expect(store.create('control/local/root.json', Buffer.from('test'))).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ generation: '123', size: String(MAX_BYTES + 1) })));
    await expect(store.read('test')).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('aborts an in-flight create and starts no reconciliation after expiry', async () => {
    const controller = new AbortController();
    let markStarted: () => void;
    const started = new Promise<void>(resolve => { markStarted=resolve; });
    const request = vi.fn(async (_url: URL, init: RequestInit) => {
      expect(init.method).toBe('POST');
      markStarted();
      return new Promise<Response>((_resolve,reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('mock aborted')), {once:true});
      });
    });
    vi.stubGlobal('fetch', request);
    const store = createArchiveStore('bucket', 'verification/staging/');
    const pending=store.create('verification/staging/runs/123/1.json',Buffer.from('fixture'),controller.signal);
    const rejected=expect(pending).rejects.toMatchObject({category:'incomplete'});
    await started;
    controller.abort();
    await rejected;
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('does not fetch content after the read budget expires on metadata', async () => {
    const controller = new AbortController();
    const request = vi.fn(async () => {
      controller.abort();
      return Response.json({generation:'1',size:'7'});
    });
    vi.stubGlobal('fetch',request);
    const store = createArchiveStore('bucket','verification/staging/');
    await expect(store.read('verification/staging/runs/123/1.json','1',controller.signal))
      .rejects.toMatchObject({category:'incomplete'});
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('bounds response streams by bytes, including metadata and error responses', async () => {
    await expect(boundedBody(new Response(Buffer.alloc(MAX_BYTES + 1)))).rejects.toThrow();
    expect((await boundedBody(new Response(Buffer.alloc(MAX_BYTES)))).length).toBe(MAX_BYTES);
  });
});
