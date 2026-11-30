/**
 * The user authentication boundary.
 *
 * `/user/*` is guarded by Cloudflare Access (the kit's `accessAuth`) and `/rest/*` by a Subsonic token. Keeping them
 * apart is a security property, so these tests are about which credential is accepted where, and, more importantly,
 * which ones are refused. They run through the real worker with really signed Access tokens (`forgeAccessRequest`),
 * so the kit's verifier runs end to end.
 *
 * The rules under test:
 *
 * 1. **`Cf-Access-Authenticated-User-Email` is never trusted.** Cloudflare documents it as a *response* header it
 *    sets; if it is read back as a *request* header, any caller can name themselves.
 * 2. **A bypass is gated on an allow-list of environments, not a deny-list.** The dangerous direction is an unknown
 *    `ENVIRONMENT` silently enabling it, because a deny-list authenticates every unauthenticated request as one user.
 * 3. **An unverified identity inside the trusted binding still does not authenticate.**
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accessJwksFetch, forgeAccessRequest } from '@rexezuge/testing';
import { DEFAULT_DEMO_USER_EMAIL } from '@edge-sonic/backend-runtime/config';
import { createHarness, ORIGIN } from './helpers/harness';
import type { Harness } from './helpers/harness';

const TEAM = 'https://example.cloudflareaccess.com';
const AUD = 'test-audience';
const PRODUCTION = { ENVIRONMENT: 'production', TEAM_DOMAIN: TEAM, POLICY_AUD: AUD, DEV_AUTH_EMAIL: undefined };

let harness: Harness;
beforeEach(async () => {
  harness = await createHarness();
  vi.stubGlobal('fetch', accessJwksFetch(TEAM));
});
afterEach(() => {
  vi.unstubAllGlobals();
  harness.close();
});

async function me(env: Record<string, unknown>, init: RequestInit = {}): Promise<Response> {
  return await harness.fetch(`${ORIGIN}/user/me`, env, init);
}

async function signedIn(email: string, extra: { emailVerified?: boolean; aud?: string } = {}): Promise<Request> {
  return await forgeAccessRequest(`${ORIGIN}/user/me`, {
    email,
    aud: extra.aud ?? AUD,
    teamDomain: TEAM,
    emailVerified: extra.emailVerified,
  });
}

async function viaToken(env: Record<string, unknown>, request: Request): Promise<Response> {
  return await me(env, { headers: Object.fromEntries(request.headers) });
}

describe('the dev bypass', () => {
  it('returns the fixed address in demo mode, without any credential', async () => {
    // Demo mode is a deliberate, environment-gated "no login at all" switch. It exists so a public demo can be tried
    // without provisioning, which is exactly why it must be impossible to turn on in production.
    const response = await me({ ENVIRONMENT: 'development', DEMO_MODE: 'true', DEV_AUTH_EMAIL: undefined });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { email: string }).email).toBe(DEFAULT_DEMO_USER_EMAIL);
  });

  it('lowercases the configured address, because the user API keys on it', async () => {
    const response = await me({ ENVIRONMENT: 'development', DEV_AUTH_EMAIL: '  Operator@Example.COM  ' });
    expect(((await response.json()) as { email: string }).email).toBe('operator@example.com');
  });

  it('is inert in production, and in an environment it does not recognize', async () => {
    // The allow-list, not a deny-list: `staging`, `Preview`, and a misspelled `prodcution` all fall on the safe side.
    for (const environment of ['production', 'Preview', 'staging', 'prodcution', '', undefined]) {
      const response = await me({ ...PRODUCTION, ENVIRONMENT: environment, DEV_AUTH_EMAIL: 'operator@example.com' });
      expect(response.status, String(environment)).toBe(401);
    }
  });
});

describe('the header Access sets is not a credential', () => {
  it('rejects a request carrying only Cf-Access-Authenticated-User-Email', async () => {
    // Cloudflare sets that header on the *response* to the browser; reading it back from the request means any caller
    // can send it and name themselves.
    const response = await me(PRODUCTION, { headers: { 'cf-access-authenticated-user-email': 'attacker@example.com' } });
    expect(response.status).toBe(401);
  });

  it('rejects it even alongside a forged Cookie', async () => {
    const response = await me(PRODUCTION, {
      headers: { 'cf-access-authenticated-user-email': 'attacker@example.com', cookie: 'CF_Authorization=anything' },
    });
    expect(response.status).toBe(401);
  });
});

describe('a signed Access assertion', () => {
  it('authenticates the operator, lowercased', async () => {
    const response = await viaToken(PRODUCTION, await signedIn('Ann@Example.com'));
    expect(response.status).toBe(200);
    expect(((await response.json()) as { email: string }).email).toBe('ann@example.com');
  });

  it('is refused when the audience is not this application', async () => {
    const response = await viaToken(PRODUCTION, await signedIn('ann@example.com', { aud: 'another-application' }));
    expect(response.status).toBe(401);
  });

  it('is refused when the identity says its address is unverified', async () => {
    // A false-negative here is an unauthenticated user API.
    const response = await viaToken(PRODUCTION, await signedIn('ann@example.com', { emailVerified: false }));
    expect(response.status).toBe(401);
  });

  it('is refused when it is garbage, with one message that does not say which part was wrong', async () => {
    // Telling an unauthenticated caller which part of the token they got right is a free oracle for building a valid one.
    const response = await me(PRODUCTION, {
      headers: { 'cf-access-jwt-assertion': 'eyJhbGciOiJSUzI1NiJ9.eyJlbWFpbCI6ImFubkBleGFtcGxlLmNvbSJ9.sig' },
    });
    expect(response.status).toBe(401);
    expect(((await response.json()) as { Exception: { Message: string } }).Exception.Message).toBe(
      'Cloudflare Access authentication failed.',
    );
  });
});

describe('the Access binding', () => {
  const binding = (identity: unknown, throws = false) => ({
    getIdentity: async () => {
      if (throws) throw new Error('binding unavailable');
      return identity;
    },
  });

  it('accepts a verified identity, lowercased and trimmed', async () => {
    const response = await me({ ...PRODUCTION, ACCESS: binding({ email: '  Ann@Example.com ', emailVerified: true }) });
    expect(response.status).toBe(200);
    expect(((await response.json()) as { email: string }).email).toBe('ann@example.com');
  });

  it('refuses an explicitly unverified identity, in either spelling', async () => {
    // Cloudflare has used both spellings. Accepting one and not the other is a fail-open that only shows in production.
    for (const flag of [{ emailVerified: false }, { email_verified: false }]) {
      const response = await me({ ...PRODUCTION, ACCESS: binding({ email: 'ann@example.com', ...flag }) });
      expect(response.status, JSON.stringify(flag)).toBe(401);
    }
  });

  it('refuses when the binding throws, answers nothing, or has no address', async () => {
    for (const access of [binding(undefined, true), binding(undefined), binding({ email: ' '.repeat(3) })]) {
      expect((await me({ ...PRODUCTION, ACCESS: access })).status).toBe(401);
    }
  });

  it('refuses when there is no binding at all, with the single authentication message', async () => {
    const response = await me(PRODUCTION);
    expect(response.status).toBe(401);
    expect(((await response.json()) as { Exception: { Message: string } }).Exception.Message).toMatch(/authentication failed/i);
  });
});

describe('the two identity systems stay apart', () => {
  it('does not accept a Subsonic credential on /user', async () => {
    const response = await harness.fetch(harness.restUrl('ping').replace('/rest/ping.view', '/user/me'), PRODUCTION);
    expect(response.status).toBe(401);
  });
});
