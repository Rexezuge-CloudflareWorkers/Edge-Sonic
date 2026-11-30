/**
 * The rate-limit rules, over the kit's limiter.
 *
 * All buckets are **per-isolate token buckets** and every one **fails open**: a limiter that fails closed takes
 * down playback for every user when its own in-memory state is cold, which is what a fresh isolate is after a
 * deploy. These limits are a speed bump against abuse, not a security control.
 *
 * ### The authentication control is elsewhere, and deliberately different
 *
 * `SubsonicAuthService`'s failure counter is **D1-backed and fails closed**, because the threat it defends against
 * is an attacker who is already being turned away, and an unreadable counter means the server has no idea how many
 * attempts it has absorbed. Two limiters with opposite failure semantics is correct: they defend against different
 * things.
 *
 * ### `/rest` throttles answer in the format the client asked for
 *
 * A throttled `/rest` request is a `429` whose body is a `<subsonic-response status="failed">` in the requested format
 * (`f=json` included), because a client that cannot parse the body treats the throttle as a server error and retries
 * at once. The kit's `rateLimits` rules shape a rejection per path but cannot see the request, so the `/rest` rules
 * run the kit's limiter (`rateLimit`, the same engine) as `beforeAuth` hooks with an `onThrottled` that can.
 *
 * ### Which slot a rule runs in is its key
 *
 * `/rest` and `/share` have no ambient identity (a Subsonic client authenticates inside the dispatcher, a share
 * visitor has none), so they key on the client address and run before authentication. `/user/*` keys on the
 * resolved operator and runs after it, so several operators behind one NAT do not share a bucket.
 */
import { AppConfiguration } from '@edge-sonic/backend-runtime/config';
import { rateLimit } from '@rexezuge/http';
import type { RateLimitContext } from '@rexezuge/http';
import type { FamilyMiddleware, RateLimitRule } from '@rexezuge/http/hono';
import { ErrorCode, SubsonicError, errorResponse, resolveFormat } from '@edge-sonic/subsonic';

/**
 * Stream budget, read from the request's own configuration: `env` does not exist when the rule table is built, and
 * a constant named `STREAM_RATE_LIMIT` is how the variable once looked configured while nothing read it.
 */
function streamLimitFor(c: RateLimitContext): number {
  return AppConfiguration.fromEnv(c.env).getStreamRateLimit();
}

/**
 * The `/rest` limits: a path pattern, a bucket and a budget. The reasons are the budgets' own.
 */
const REST_LIMITS: ReadonlyArray<{ path: string; keyPrefix: string; max: number | ((c: RateLimitContext) => number); reason: string }> = [
  { path: '/rest/stream*', keyPrefix: 'stream', max: streamLimitFor, reason: 'Range requests multiply: a seek is a request.' },
  { path: '/rest/download*', keyPrefix: 'download', max: 60, reason: 'A whole-file fetch is unbounded egress, unlike a range.' },
  { path: '/rest/getCoverArt*', keyPrefix: 'coverart', max: 300, reason: 'Clients request artwork per grid cell: frequent but small.' },
  {
    path: '/rest/getScanStatus*',
    keyPrefix: 'scanstatus',
    max: 120,
    reason: 'Polling drives the scan, so it is capped, but generously: a client legitimately polls during one.',
  },
];

/**
 * One `/rest` limiter as a `beforeAuth` hook. Keyed on the client address (there is no identity before the
 * dispatcher authenticates), failing open like every limiter here.
 */
function restLimiter(limit: (typeof REST_LIMITS)[number]): { path: string; handler: FamilyMiddleware<Cloudflare.Env> } {
  const handler = rateLimit({
    windowMs: 60_000,
    max: limit.max,
    keyPrefix: limit.keyPrefix,
    onThrottled: (retryAfter, c) =>
      errorResponse(
        new SubsonicError(ErrorCode.Generic, `Too many requests. Retry after ${retryAfter}s.`),
        { format: resolveFormat(c.req.query?.('f')), jsonpCallback: c.req.query?.('callback') ?? null },
        true,
      ),
  });
  return { path: limit.path, handler };
}

const REST_RATE_LIMITERS = REST_LIMITS.map((limit) => restLimiter(limit));

/**
 * The `/share` and `/user` rules, through the kit's `rateLimits`.
 */
const RATE_LIMITS: ReadonlyArray<RateLimitRule<Cloudflare.Env>> = [
  // A shared track is a range request like `/rest/stream`, so the budget must allow seeking.
  { path: '/share/:id/stream', keyPrefix: 'sharestream', windowMs: 60_000, max: 120, key: 'ip' },
  // Each view increments `visit_count`, so an unbounded public page would be an unbounded D1 write.
  { path: '/share/:id', keyPrefix: 'sharepage', windowMs: 60_000, max: 60, key: 'ip' },
  // Probe and rescan actions perform live outbound requests with a stored credential.
  { path: '/user/*', keyPrefix: 'user', windowMs: 60_000, max: 60 },
];

export { RATE_LIMITS, REST_LIMITS, REST_RATE_LIMITERS };
