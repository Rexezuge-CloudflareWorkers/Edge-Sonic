/**
 * The worker: the kit's `createApiApp`, the repo's routes, and the queue and cron entrypoints.
 *
 * The scan loop and the heavy tag-picture CPU run in the per-library `ScanWorker` Durable Object when the `SCAN`
 * binding is configured; without it the same services run in-fetch (tests, local dev). See `workers/scanStubs.ts`.
 *
 * ### The kit owns the order; this file owns what is mounted
 *
 * ```
 * request id + logger → security headers → hardening → ip limits → hooks (scope, preflight, /user/ redirect)
 *   → auth (/user/* only) → identity limits → routes
 * ```
 *
 * The scope middleware is a `beforeAuth` hook because `/rest` and `/share` need the request scope too, and neither
 * passes through authentication here. `/rest/*` authenticates itself inside the dispatcher, because its
 * credentials arrive as Subsonic parameters rather than as headers.
 *
 * ### What the kit's guards mean for each surface
 *
 * - `/user/*`: Cloudflare Access, a JSON-only content-type guard, and the origin guard (a browser mutation must
 *   carry this origin). Nothing on this surface carries media, so the default 1 MiB body ceiling is generous.
 * - `/rest/*`: none of the content-type or origin guards apply (their paths are `/user/*` only), so no exception
 *   has been carved out of any guard. Subsonic clients are native applications that send no `Origin`, and a
 *   `POST` there is form-encoded. The method guard and the body ceiling do apply, and their rejections are
 *   Subsonic envelopes (`app/restShapes.ts`).
 * - `/share/*`: public and read-only.
 *
 * ### Media playback in a web client
 *
 * The kit sends `Cross-Origin-Resource-Policy: same-origin` on every response, which stops a browser-based
 * Subsonic client on another origin from playing `<audio src=".../rest/stream">` or showing `getCoverArt`. Those
 * three paths, and only those, are relaxed to `cross-origin` for a 2xx `GET`/`HEAD`. They still require Subsonic
 * credentials, and an error, a 429 or any other path stays `same-origin`.
 */
import { AbstractEntrypointWorker } from '@rexezuge/runtime';
import type { WorkerExecutionContext, WorkerScheduledController } from '@rexezuge/runtime';
import { isD1DailyLimitError } from '@rexezuge/d1';
import { createApiApp } from '@rexezuge/http/hono';
import type { ApiApp } from '@rexezuge/http/hono';
import { AppConfiguration } from '@edge-sonic/backend-runtime/config';
import { createLogger } from '@edge-sonic/backend-runtime/logger';
import { API_BASE_PATH, errorResponse, resolveFormat } from '@edge-sonic/subsonic';
import { toSubsonicError } from '@edge-sonic/backend-services/errors';
import { createScanWorkerScope } from '@edge-sonic/background/ScanWorkerFactory';
import { consumeQueueMessage, librariesDueForCron } from '@edge-sonic/background/queueConsumers';
import { createRequestScope, Tokens } from '@edge-sonic/backend-services/composition';
import { registerShareRoutes } from '../share/routes';
import { registerUserRoutes } from '../user/routes';
import { registerContractRoutes } from '../user/contractRoutes';
import { scopeMiddleware } from '../middleware';
import { dispatchRest } from '../rest/dispatch';
import { SPA_HTML } from '../generated/spa-shell';
import { allowanceMessage } from '../app/allowanceMessage';
import { withShareHeaders } from '../app/shareHeaders';
import { userAccessAuth } from '../app/auth';
import { RATE_LIMITS, REST_RATE_LIMITERS } from '../app/rateLimits';
import { ERROR_SHAPES } from '../app/restShapes';
import { MEDIA_PATHS, isSensitivePath } from '../app/mediaPaths';

const logger = createLogger('EdgeSonicWorker');

/**
 * The paths the SPA shell answers.
 *
 * A browser navigating to a client-side route sends **no API call** for the worker to authenticate, so every one of
 * these has to return the shell rather than fall through to a 404 — a route missing from this list renders as a
 * not-found page to anyone who bookmarks it or follows a link, while working for the operator who typed it in the
 * address bar of an already-loaded tab.
 *
 * It must stay in step with `SpaViewRouter`'s `<Route>` list. The two are one decision made in two places, which is
 * the shape that drifts, so `test/worker.int.test.ts` reads both files as source text and asserts that every
 * client-side route appears here.
 */
const SPA_ROUTES = ['/', '/libraries', '/users', '/import', '/settings'] as const;

function buildApp(): ApiApp<Cloudflare.Env> {
  return createApiApp<Cloudflare.Env>({
    logger: (env) => createLogger('api', 'Rexezuge-CloudflareWorkers/Edge-Sonic', env),
    sensitivePaths: ['/user/*', isSensitivePath, '/share/*'],
    securityHeaders: { crossOriginResourcePolicy: { paths: MEDIA_PATHS.map((match) => ({ match, policy: 'cross-origin' as const })) } },
    hardening: { contentType: { paths: ['/user/*'] } },
    errors: { dailyLimit: isD1DailyLimitError, shapes: ERROR_SHAPES },
    auth: { '/user/*': userAccessAuth() },
    rateLimits: RATE_LIMITS,
    docs: false,
    hooks: {
      afterAuth: [{ path: '/user/*', handler: allowanceMessage }],
      beforeAuth: [
        // `/rest` limits answer in the Subsonic envelope, in the format the client asked for.
        ...REST_RATE_LIMITERS,
        // One request scope per request, for `/rest`, `/share` and `/user` alike.
        scopeMiddleware,
        // A Fetch-spec preflight carries no credentials by design, so it is answered before authentication. It names no
        // allowed origin: the operator SPA is same-origin, and a deployment that needs a cross-origin client opts in
        // explicitly, because reflecting any origin would let a page on any site drive this API with the caller's cookie.
        async (c, next) => {
          if (c.req.method !== 'OPTIONS' || c.req.header('access-control-request-method') === undefined) return await next();
          return new Response(null, {
            status: 204,
            headers: {
              'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
              'Access-Control-Allow-Headers': 'Content-Type',
              'Access-Control-Max-Age': '86400',
              Vary: 'Origin',
            },
          });
        },
        // Where the sign-in button lands. Access redirects back to the URL it interrupted, so a successful sign-in
        // arrives here carrying a cookie the Worker cannot itself verify: it is the completion of a navigation, not an
        // API call, and `/user/*` authentication would reject it. The SPA mounts at `/` and reads the current user.
        {
          path: '/user/*',
          handler: async (c, next) => (c.req.method === 'GET' && c.req.path === '/user/' ? c.redirect('/') : await next()),
        },
      ],
    },
    routes: (_app, raw) => {
      const { hono } = raw;
      hono.get('/health', (c) => c.json({ ok: true, service: 'edge-sonic', apiVersion: '1.16.1' }));
      // The operator SPA, for its own routes only: `/rest` and `/user` are API surfaces and must never return HTML.
      for (const route of SPA_ROUTES) hono.get(route, (c) => c.html(SPA_HTML));
      registerShareRoutes(hono);
      registerUserRoutes(hono);
      registerContractRoutes(raw);
      // `/rest/*` authenticates itself, inside the dispatcher.
      hono.all(`${API_BASE_PATH}/*`, async (c) => {
        const outcome = await dispatchRest(c, new URL(c.req.url).pathname, c.req.raw);
        return outcome instanceof Response ? outcome : outcome.response;
      });
      // A bare `/rest` is a client mistake, answered with the envelope so the client can report it.
      hono.all(API_BASE_PATH, (c) =>
        errorResponse(toSubsonicError(new Error('No endpoint named')), {
          format: resolveFormat(new URL(c.req.url).searchParams.get('f')),
          jsonpCallback: null,
        }),
      );
    },
  });
}

class EdgeSonicWorker extends AbstractEntrypointWorker {
  protected readonly app = buildApp();

  /**
   * Configuration problems are silent at runtime — a bad numeric var falls back to its default, a missing
   * feature key only shows up as a 500 on one endpoint — so they are reported exactly once, not per request.
   */
  private configChecked = false;

  protected async onRequest(request: Request, env: Cloudflare.Env, ctx: ExecutionContext): Promise<Response> {
    if (!this.configChecked) {
      this.configChecked = true;
      try {
        for (const warning of AppConfiguration.fromEnv(env).validate()) logger.warn(`[config] ${warning}`);
      } catch {
        logger.error('[config] validation failed');
      }
    }
    return withShareHeaders(request, await this.app.fetch(request, env, ctx));
  }

  /**
   * Queue consumer: one bounded chunk per message.
   *
   * A message that cannot be processed (unknown shape, gone library) is acknowledged — redelivery cannot fix either.
   * A message whose processing failed is retried with backoff, and once Cloudflare's `max_retries` is spent it lands
   * in the dead-letter queue. A throw that kills the whole batch would retry *every* message in it, including the ones
   * that succeeded, so the decision is per message.
   */
  public async onQueue(batch: { messages: Array<{ body: unknown; ack?(): void; retry?(): void }> }, env: Cloudflare.Env): Promise<void> {
    for (const message of batch.messages) {
      try {
        await consumeQueueMessage(message.body, () => createScanWorkerScope(env));
        message.ack?.();
      } catch {
        logger.error('[queue] message failed; it will be retried, and dead-lettered once the retry budget is spent');
        message.retry?.();
      }
    }
  }

  /**
   * Cron maintenance: enqueue one scan-chunk per registered library.
   *
   * Enqueues rather than walks: a cron invocation has the same 50-subrequest ceiling as any other, so walking here
   * would truncate after one folder. Fail-soft when queues or D1 are unavailable — the alarm and poll paths remain
   * the truth.
   */
  public async onScheduled(_event: WorkerScheduledController, env: Cloudflare.Env, _ctx: WorkerExecutionContext): Promise<void> {
    try {
      const scope = createRequestScope(env);
      const queue = scope.get(Tokens.QueueService);
      if (!queue.hasScanQueue()) return;
      const scopeFor = () => createScanWorkerScope(env);
      for (const libraryId of await librariesDueForCron(scopeFor)) {
        await queue.enqueueScan(libraryId);
      }
    } catch {
      logger.error('[cron] scheduled fanout failed');
    }
  }
}

export { EdgeSonicWorker };
