/**
 * The baseline security headers, and the `no-store` predicate.
 *
 * ### The predicate is the thing worth testing
 *
 * `isSensitivePath` descends from a predicate inherited from the reference project as
 * `startsWith('/user/')` — that project's private surface. This worker registers no
 * `/user/` route, so the predicate could never return `true` and the `Cache-Control:
 * no-store` branch below it was **unreachable**: `/user/me` and `/user/users`
 * shipped with no `Cache-Control` at all, and the code read as though they did.
 *
 * A predicate copied from another router's route table is not a conservative default.
 * It is an unconditional no-op, and nothing else in the app would have said so — the
 * `/rest` envelope sets its own `no-store`, so the tests that existed all passed.
 */
import { describe, expect, it } from 'vitest';
import { SECURITY_HEADERS } from '@rexezuge/http';
import { createHarness } from './helpers/harness';
import type { Harness } from './helpers/harness';
import { ORIGIN } from './helpers/harness';
import { isMediaPath, isSensitivePath } from '../apps/api/src/app/mediaPaths';
import { RATE_LIMITS, REST_LIMITS } from '../apps/api/src/app/rateLimits';

describe('isSensitivePath', () => {
  it('names a path this router actually serves', () => {
    // Every prefix here is registered in `EdgeSonicWorker`. A prefix with no route is the bug this file exists to prevent.
    expect(isSensitivePath('/rest/getSong.view')).toBe(true);
    expect(isSensitivePath('/rest')).toBe(true);
  });

  it('leaves media to its origin, because the kit refuses a path that is both relaxed and no-store', () => {
    for (const path of ['/rest/stream.view', '/rest/stream', '/rest/download.view', '/rest/getCoverArt.view', '/rest/getCoverArt.do']) {
      expect(isMediaPath(path), path).toBe(true);
      expect(isSensitivePath(path), path).toBe(false);
    }
    expect(isMediaPath('/rest/getSong.view')).toBe(false);
    expect(isMediaPath('/rest/streamHack.view')).toBe(false);
  });

  it('does not match a bare path without the separator', () => {
    expect(isSensitivePath('/restful')).toBe(false);
    expect(isSensitivePath('/health')).toBe(false);
  });
});

describe('the headers on a real response', () => {
  it('carries the baseline and no-store on the user API', async () => {
    const harness: Harness = await createHarness();
    try {
      const response = await harness.fetch(`${ORIGIN}/user/users`);
      expect(response.status).toBe(200);
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect(response.headers.get(name), name).toBe(value);
      }
      // The assertion that would have caught the inherited predicate.
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-request-id')).toBeTruthy();
      const body = (await response.json()) as { users: unknown[] };
      expect(body.users.length).toBeGreaterThan(0);
    } finally {
      harness.close();
    }
  });

  it('sends HSTS over https, and the SPA shell gets the strict CSP with no inline script', async () => {
    const harness = await createHarness();
    try {
      const response = await harness.fetch(`${ORIGIN}/health`);
      expect(response.status).toBe(200);
      expect(response.headers.get('strict-transport-security')).toBe('max-age=31536000; includeSubDomains');
      // JSON, not HTML: the CSP belongs to the shell only.
      expect(response.headers.get('content-security-policy')).toBeNull();

      const shell = await harness.fetch(`${ORIGIN}/`);
      expect(shell.headers.get('content-type')).toContain('text/html');
      const csp = shell.headers.get('content-security-policy') ?? '';
      // The old policy said `script-src 'self' 'unsafe-inline'`. The built shell carries only a module script with a
      // `src`, so the kit's strict policy is enough and nothing can execute an injected inline script.
      expect(csp).toContain("script-src 'self';");
      expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(csp).toContain("frame-ancestors 'none'");
    } finally {
      harness.close();
    }
  });
});

describe('the rate-limit table', () => {
  it('runs `/rest` and `/share` before authentication and `/user` after it', () => {
    // A rule's key decides its slot: an address key runs before auth, so the auth step itself is throttled, and
    // the identity key runs after it, so operators behind one NAT do not share a bucket.
    for (const rule of RATE_LIMITS) {
      if (rule.path.startsWith('/user/')) expect(rule.key ?? 'identity', rule.keyPrefix).toBe('identity');
      else expect(rule.key, rule.keyPrefix).toBe('ip');
    }
    expect(REST_LIMITS.every((limit) => limit.path.startsWith('/rest/'))).toBe(true);
    expect(RATE_LIMITS.some((rule) => rule.path.startsWith('/share/'))).toBe(true);
    expect(RATE_LIMITS.some((rule) => rule.path.startsWith('/user/'))).toBe(true);
  });

  it('gives every rule a positive budget and window, and no two share a bucket namespace', () => {
    for (const rule of RATE_LIMITS) {
      expect(typeof rule.max === 'function' || rule.max > 0, rule.keyPrefix).toBe(true);
      expect(rule.windowMs, rule.keyPrefix).toBeGreaterThan(0);
    }
    const prefixes = [...RATE_LIMITS.map((rule) => rule.keyPrefix), ...REST_LIMITS.map((limit) => limit.keyPrefix)];
    expect(new Set(prefixes).size).toBe(prefixes.length);
    for (const limit of REST_LIMITS) expect(limit.reason.trim().length, limit.keyPrefix).toBeGreaterThan(20);
  });
});

describe('the headers on a share page', () => {
  const SHARE_CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

  it('never caches the capability id, sends no Referer, and keeps its exact strict CSP', async () => {
    // A share id is the whole credential. The page lists attacker-controlled filenames, so it keeps the policy it always had
    // rather than the kit's `default-src 'self'`, which the kit would otherwise write over it.
    //
    // TODO(sdk): kit `securityHeaders.paths` is HTML-only and never applies on a sensitive path, so the override in `app/shareHeaders.ts` stays; see the note there.
    const harness: Harness = await createHarness();
    try {
      const response = await harness.fetch(`${ORIGIN}/share/does-not-exist`);
      // The 404 is the answer, and the headers must still be there.
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.get('content-security-policy')).toBe(SHARE_CSP);
      // The rest of the kit's baseline is still there.
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    } finally {
      harness.close();
    }
  });

  it('leaves every other page on the kit policy', async () => {
    const harness: Harness = await createHarness();
    try {
      const shell = await harness.fetch(`${ORIGIN}/`);
      expect(shell.headers.get('referrer-policy')).toBe('same-origin');
      expect(shell.headers.get('content-security-policy')).toContain("default-src 'self'");
      expect(shell.headers.get('content-security-policy')).not.toBe(SHARE_CSP);
      const lookalike = await harness.fetch(`${ORIGIN}/sharing`);
      expect(lookalike.headers.get('content-security-policy')).not.toBe(SHARE_CSP);
    } finally {
      harness.close();
    }
  });
});
