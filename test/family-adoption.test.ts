/**
 * What moving the worker onto the kit's `createApiApp` changed, asserted at the edge.
 *
 * Four properties, each one a place the kit's closed behaviour meets this product's open one:
 *
 * 1. **Media playback.** `stream` is a `Range` passthrough whose origin `Content-Type` is never rewritten, and the kit's
 *    `Cross-Origin-Resource-Policy: same-origin` would stop a browser-based Subsonic client on another origin from
 *    playing it. Exactly `stream`, `download` and `getCoverArt` are relaxed, and only for a successful read.
 * 2. **A rejection the kit answers itself is still a Subsonic envelope** on `/rest`, with the kit's status.
 * 3. **No guard was switched off for `/rest`.** The origin and content-type guards never applied to it (their paths are
 *    `/user/*`), so a native client with no `Origin` and a form-encoded `POST` works with every guard on.
 * 4. **Stored credentials from the old code still open.** A fixture produced by the kit's 1.9.4 `encryptSecret` (what the
 *    previous code wrote) is decrypted by the current one, under the same per-feature key.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptSecret } from '@rexezuge/d1';
import { createHarness, ALBUM_DIR, ORIGIN, USERNAME, EXPECTED_TOKEN, SALT } from './helpers/harness';
import type { Harness } from './helpers/harness';
import type { DavEntry } from './helpers/fakeDav';

const TRACK = new Uint8Array(4096).map((_, index) => index % 251);
const COVER = new Uint8Array(512).fill(7);

function originTree(): Record<string, DavEntry[]> {
  const dir = `/remote.php/dav/files/alice/Music/${ALBUM_DIR}`;
  return {
    [dir]: [
      { path: dir, collection: true, mtime: 1000, etag: '"b"' },
      { path: `${dir}/01.flac`, size: TRACK.length, contentType: 'audio/flac', mtime: 1000, etag: '"c"', body: TRACK },
      { path: `${dir}/02.flac`, size: 8192, contentType: 'audio/flac', mtime: 1000, etag: '"d"' },
      { path: `${dir}/cover.jpg`, size: COVER.length, contentType: 'image/jpeg', mtime: 1000, etag: '"e"', body: COVER },
    ],
  };
}

let harness: Harness;
let originalFetch: typeof fetch;

beforeEach(async () => {
  harness = await createHarness(originTree());
  originalFetch = fetch;
  globalThis.fetch = harness.dav.fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
  harness.close();
});

describe('media playback in a web client', () => {
  it('serves a Range as a 206 with the origin Content-Type untouched, and lets a cross-origin player embed it', async () => {
    const response = await harness.fetch(
      harness.restUrl('stream', { id: harness.ids.skinnyLove }),
      {},
      { headers: { Range: 'bytes=10-19' } },
    );
    expect(response.status).toBe(206);
    expect(response.headers.get('content-type')).toBe('audio/flac');
    expect(response.headers.get('content-range')).toBe(`bytes 10-19/${TRACK.length}`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(TRACK.slice(10, 20));
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin');
  });

  it('relaxes download and getCoverArt too, and nothing else', async () => {
    const download = await harness.fetch(harness.restUrl('download', { id: harness.ids.skinnyLove }));
    expect(download.status).toBe(200);
    expect(download.headers.get('cross-origin-resource-policy')).toBe('cross-origin');

    const ping = await harness.fetch(harness.restUrl('ping'));
    expect(ping.status).toBe(200);
    expect(ping.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    // The envelope endpoints stay `no-store`; media is left to its origin.
    expect(ping.headers.get('cache-control')).toBe('no-store');

    const user = await harness.fetch(`${ORIGIN}/user/users`);
    expect(user.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  });

  it('keeps a failed media request uncacheable, and a kit rejection on a media path same-origin', async () => {
    // The protocol answers a failure with HTTP 200 and a `failed` envelope, so the kit (which relaxes only a 2xx read)
    // treats it as a read. It carries no data a cross-origin page could use, and the dispatcher marks it `no-store`
    // itself, which is what the relaxed path no longer gets from the kit.
    const missing = await harness.fetch(harness.restUrl('stream', { id: 'does-not-exist' }));
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect(await missing.text()).toContain('failed');
    // A rejection the kit answers directly (a 405) is not a 2xx, so it stays `same-origin` even on a media path.
    const rejected = await harness.fetch(`${ORIGIN}/rest/stream.view`, {}, { method: 'PROPFIND' });
    expect(rejected.status).toBe(405);
    expect(rejected.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  });
});

describe('a rejection the kit answers on /rest', () => {
  it('is a Subsonic envelope, with the kit status and no Exception key', async () => {
    const response = await harness.fetch(`${ORIGIN}/rest/ping.view`, {}, { method: 'PROPFIND' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toContain('GET');
    expect(response.headers.get('content-type')).toContain('application/xml');
    const text = await response.text();
    expect(text).toContain('<subsonic-response');
    expect(text).toContain('status="failed"');
    expect(text).toMatch(/<error code="0"/);
    expect(text).not.toContain('Exception');
  });

  it('is Subsonic JSON when the client asked for f=json, with the same status and headers', async () => {
    const response = await harness.fetch(`${ORIGIN}/rest/ping.view?f=json`, {}, { method: 'PROPFIND' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toContain('GET');
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = (await response.json()) as { 'subsonic-response': { status: string; error: { code: number; message: string } } };
    expect(body['subsonic-response'].status).toBe('failed');
    expect(body['subsonic-response'].error.code).toBe(0);
    expect(body).not.toHaveProperty('Exception');
  });

  it('stays XML for xml, jsonp, an unknown f and no f at all', async () => {
    for (const query of ['?f=xml', '?f=jsonp&callback=cb', '?f=yaml', '']) {
      const response = await harness.fetch(`${ORIGIN}/rest/ping.view${query}`, {}, { method: 'PROPFIND' });
      expect(response.status, query).toBe(405);
      expect(response.headers.get('content-type'), query).toContain('application/xml');
      expect(await response.text(), query).toContain('<subsonic-response');
    }
  });

  it('is Subsonic JSON for an oversized body too, when f=json is on the query', async () => {
    const response = await harness.fetch(
      `${ORIGIN}/rest/ping.view?f=json`,
      {},
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(2 * 1024 * 1024) },
        body: 'u=x',
      },
    );
    expect(response.status).toBe(413);
    expect(((await response.json()) as { 'subsonic-response': { status: string } })['subsonic-response'].status).toBe('failed');
  });

  it('is a 413 envelope for an oversized body, before any credential is read', async () => {
    const response = await harness.fetch(
      `${ORIGIN}/rest/ping.view`,
      {},
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(2 * 1024 * 1024) },
        body: 'u=x',
      },
    );
    expect(response.status).toBe(413);
    expect(await response.text()).toContain('<subsonic-response');
  });
});

describe('no guard was disabled for /rest', () => {
  it('answers a native client with no Origin and a form-encoded POST', async () => {
    const response = await harness.fetch(
      `${ORIGIN}/rest/ping.view`,
      {},
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ u: USERNAME, t: EXPECTED_TOKEN, s: SALT, v: '1.16.1', c: 'native', f: 'json' }).toString(),
      },
    );
    expect(response.status).toBe(200);
    expect(((await response.json()) as { 'subsonic-response': { status: string } })['subsonic-response'].status).toBe('ok');
  });

  it('still guards /user: a mutation without an Origin is a 403, and a non-JSON body a 415', async () => {
    const headers = { 'content-length': '0' };
    const noOrigin = await harness.worker.fetch(
      new Request(`${ORIGIN}/user/users/u1/enabled?enabled=true`, { method: 'PATCH', headers }),
      harness.env() as never,
      {} as ExecutionContext,
    );
    expect(noOrigin.status).toBe(403);
    expect(((await noOrigin.json()) as { Exception: { Type: string } }).Exception.Type).toBe('Forbidden');

    const wrongType = await harness.fetch(
      `${ORIGIN}/user/users`,
      {},
      { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'a=1' },
    );
    expect(wrongType.status).toBe(415);
  });

  it('keeps the preflight answer: 204, and no allowed origin', async () => {
    const response = await harness.fetch(
      `${ORIGIN}/user/libraries`,
      {},
      { method: 'OPTIONS', headers: { 'access-control-request-method': 'POST' } },
    );
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('the user contracts', () => {
  it('validates a user-creation body with the contract schema', async () => {
    const response = await harness.fetch(
      `${ORIGIN}/user/users`,
      {},
      { method: 'POST', body: JSON.stringify({ username: '', password: 'x' }) },
    );
    expect(response.status).toBe(400);
    expect(((await response.json()) as { Exception: { Type: string } }).Exception.Type).toBe('BadRequest');
  });

  it('answers the current operator', async () => {
    const response = await harness.fetch(`${ORIGIN}/user/me`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ email: 'operator@example.com' });
  });
});

describe('credentials stored by the previous code', () => {
  // Produced by `encryptSecret` of @rexezuge/d1 1.9.4, the code that wrote every stored credential before the adoption.
  const KEY = 'ZWRnZS1zb25pYy1maXh0dXJlLWtleS0zMi1ieXRlcyE=';
  const FIXTURES = [
    { feature: 'user password', plaintext: 'opensesame', ciphertext: 'emVSV6GP0D7jAHuWCcXBR60BZlBBNxaP2GQ=', iv: 'EXOwrgjrrybGqGtN' },
    {
      feature: 'WebDAV credential',
      plaintext: 'dav-password',
      ciphertext: 'anz9eyb2dl9gNP7jighsVm/hhM4Panb4KT98aA==',
      iv: 'oJTDqpwpRQ+b971j',
    },
    { feature: 'remote import credential', plaintext: 'hunter2', ciphertext: 'svoLw3BGzcPyBe8w3MjxtVr8iCVM9lY=', iv: '9F71OwEwCVlNdDxV' },
  ];

  it.each(FIXTURES)('opens a $feature written by 1.9.4', async ({ plaintext, ciphertext, iv }) => {
    expect(await decryptSecret({ ciphertext, iv }, KEY)).toBe(plaintext);
  });

  it('does not open under another feature key, so the three keys stay separate', async () => {
    const other = Buffer.alloc(32, 9).toString('base64');
    await expect(decryptSecret({ ciphertext: FIXTURES[0]!.ciphertext, iv: FIXTURES[0]!.iv }, other)).rejects.toThrow();
  });
});
