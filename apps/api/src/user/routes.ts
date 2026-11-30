import { Tokens } from '@edge-sonic/backend-services/composition';
import { BadRequestError } from '@rexezuge/errors';
import { BaseRoute } from '../endpoints/BaseRoute';
import type { UserContext } from '../endpoints/BaseRoute';
import { listLibrarySummaries } from './librarySummary';
import { registerImportRoutes } from './importRoutes';
import { registerIndexDropRoutes } from './indexDropRoutes';

/**
 * Read a path parameter that the route pattern guarantees exists.
 *
 * `c.req.param` is typed `string | undefined`, and a `!` at every call site would
 * hide the real question — which is that an absent id must not become the string
 * "undefined" and query for it.
 */
function requireParam(c: UserContext, name: string): string {
  const value = c.req.param(name);
  if (value === undefined || value.length === 0) {
    throw new BadRequestError(`Missing path parameter "${name}".`);
  }
  return value;
}

/**
 * The library list, with each library's indexed track count and scan state.
 *
 * The projection lives in `librarySummary.ts` rather than here because it is a read across
 * three stores — `libraries`, `scan_state`, `songs` — and two decisions in particular
 * belong to it: `songCount` was a literal `0` no client read, and `scan` is nullable because
 * a library that has **never been scanned** is a different state from one that is `idle`.
 *
 * ### Why it asks each library's Durable Object
 *
 * Because a pause is stored there and nowhere else. D1 enforces its daily row allowance by
 * refusing **every** query until midnight UTC, so the two D1 reads this projection needs both
 * fail at once — and the failure that needs reporting is the one thing D1 cannot then be asked
 * about. One RPC per library, issued with the same meter as everything else on the page, is what
 * makes "paused until 00:00 UTC" renderable instead of a `500`.
 *
 * It is a *read*, so a poll of this page still spends no D1 rows — which matters, because the
 * page is polled every few seconds by an operator watching a scan, and the whole point of the
 * pause is that writes are what ran out.
 */
async function listLibraries(c: UserContext): Promise<Response> {
  const scope = BaseRoute.getScope(c);
  const driver = scope.get(Tokens.ScanDriver);
  const enrich = scope.get(Tokens.EnrichDriver);
  return c.json({
    libraries: await listLibrarySummaries(
      scope,
      (libraryId) => driver.stateForLibraryList(libraryId),
      (libraryId) => enrich.stateForLibraryList(libraryId),
    ),
  });
}

async function createLibrary(c: UserContext): Promise<Response> {
  const { malformed, oversized, body } = await BaseRoute.readJson<Record<string, unknown>>(c);
  if (malformed) return BaseRoute.jsonError(c, 'Request body is not valid JSON.', 400);
  if (oversized) return BaseRoute.jsonError(c, 'Request body is too large.', 413);

  const scope = BaseRoute.getScope(c);
  const created = await scope.get(Tokens.LibraryService).create({
    ownerId: c.get('AuthenticatedUserEmailAddress'),
    slug: BaseRoute.requireString(body, 'slug', 64),
    baseUrl: BaseRoute.requireString(body, 'baseUrl', 2048),
    rootPath: BaseRoute.optionalString(body, 'rootPath', 1024) ?? '/',
    davUsername: BaseRoute.requireString(body, 'davUsername', 256),
    davPassword: BaseRoute.requireString(body, 'davPassword', 256),
    displayName: BaseRoute.optionalString(body, 'displayName', 128),
  });
  return c.json({ id: created.id, slug: created.slug }, 201);
}

async function updateLibrary(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  const { malformed, body } = await BaseRoute.readJson<Record<string, unknown>>(c);
  if (malformed) return BaseRoute.jsonError(c, 'Request body is not valid JSON.', 400);

  const scope = BaseRoute.getScope(c);
  const service = scope.get(Tokens.LibraryService);
  const existing = await service.findById(id);
  if (!existing) return BaseRoute.jsonError(c, 'Library not found.', 404);

  const password = BaseRoute.optionalString(body, 'davPassword', 256);
  await service.update(id, {
    slug: BaseRoute.requireString(body, 'slug', 64),
    baseUrl: BaseRoute.requireString(body, 'baseUrl', 2048),
    rootPath: BaseRoute.optionalString(body, 'rootPath', 1024) ?? existing.root_path,
    davUsername: BaseRoute.requireString(body, 'davUsername', 256),
    displayName: BaseRoute.optionalString(body, 'displayName', 128),
  });
  if (password !== null) await service.setPassword(id, password);
  return c.json({ ok: true });
}

async function deleteLibrary(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  const scope = BaseRoute.getScope(c);
  await scope.get(Tokens.LibraryService).delete(id);
  return c.json({ ok: true });
}

/**
 * Probe a library.
 *
 * The one operator action that performs a live outbound request with the stored
 * credential, so it is a separate route rather than a query flag on `GET
 * /libraries`: an operator clicking "test" should be able to do it without a
 * `GET` being able to.
 */
async function probeLibrary(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  const scope = BaseRoute.getScope(c);
  const service = scope.get(Tokens.LibraryService);
  const library = await service.findById(id);
  if (!library) return BaseRoute.jsonError(c, 'Library not found.', 404);
  return c.json(await service.probe(library));
}

async function startScan(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  const scope = BaseRoute.getScope(c);
  const library = await scope.get(Tokens.LibraryService).findById(id);
  if (!library) return BaseRoute.jsonError(c, 'Library not found.', 404);
  return c.json(await scope.get(Tokens.ScanDriver).start(library));
}

/**
 * The operator surface's read of one library's scan state.
 *
 * `readState`, and **not** `pollStatus`. `/rest/getScanStatus` reaches `pollStatus`, which advances
 * on the client-driven path; this one must not, because an operator's page polls it every few
 * seconds and a poll that also ran a chunk would make reading a scan *be* a scan. The two were one
 * ternary each, giving opposite answers to the same question — which is the pair of answers this
 * port exists to name.
 */
async function scanStatus(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  return c.json(await BaseRoute.getScope(c).get(Tokens.ScanDriver).readState(id));
}

/**
 * Advance one scan chunk.
 *
 * A `POST` for the same reason `probe` is: this performs live outbound requests with
 * the stored credential, and a `GET` that can be triggered by a link is a `GET` that
 * can be triggered by a prefetcher.
 *
 * ### Why this route exists
 *
 * The scan is alarm-driven when the `SCAN` binding is configured — the DO advances
 * itself and this route is a manual single-chunk trigger. Without the binding the
 * scan is client-driven, and this route is the read/advance pair the operator
 * surface was missing: `GET` for the state without incurring any of the work,
 * `POST` to do one bounded chunk of it. It is also the only place
 * `ChunkResult.stoppedBy` is readable, since the Subsonic envelope carries just
 * `scanning` and `count`.
 */
async function stepScan(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  const scope = BaseRoute.getScope(c);
  const library = await scope.get(Tokens.LibraryService).findById(id);
  if (!library) return BaseRoute.jsonError(c, 'Library not found.', 404);
  return c.json(await scope.get(Tokens.ScanDriver).advance(library));
}

async function startEnrich(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  const scope = BaseRoute.getScope(c);
  const library = await scope.get(Tokens.LibraryService).findById(id);
  if (!library) return BaseRoute.jsonError(c, 'Library not found.', 404);
  return c.json(await scope.get(Tokens.EnrichDriver).start(library));
}

/**
 * The operator surface's read of one library's enrichment state.
 *
 * A read, and not a poll that advances: the page polls it every few seconds while a run
 * proceeds on the object's alarm, and a poll that also ran a chunk would make reading an
 * enrichment *be* one. The in-process fallback reports `null` until nothing remains for
 * the same reason the scan's list overlay does — progress lives in Durable Object
 * storage, so with no object there is no run to report.
 */
async function enrichStatus(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  return c.json(await BaseRoute.getScope(c).get(Tokens.EnrichDriver).readState(id));
}

/**
 * Advance one enrichment chunk.
 *
 * A `POST` for the same reason `stepScan` is: this performs live outbound requests with
 * the stored credential, and a `GET` that can be triggered by a link is a `GET` that
 * can be triggered by a prefetcher. Without the `ENRICH` binding this is the only thing
 * that moves a run at all — the client-driven path, one bounded chunk per call.
 */
async function stepEnrich(c: UserContext): Promise<Response> {
  const id = requireParam(c, 'id');
  const scope = BaseRoute.getScope(c);
  const library = await scope.get(Tokens.LibraryService).findById(id);
  if (!library) return BaseRoute.jsonError(c, 'Library not found.', 404);
  return c.json(await scope.get(Tokens.EnrichDriver).advance(library));
}

/**
 * Register the user API.
 *
 * Operator-only: authentication proves who the caller is, and every route here
 * is an operator action. The `/user` path matches the reference project; the
 * authorization model does not change with it.
 *
 * `accessAuth` on `/user/*` must already have run (the kit mounts it before `routes`) — the order is
 * set in the worker constructor, and every route here reads `c.get('AuthenticatedUserEmailAddress')`,
 * so a route registered before that middleware would see an undefined identity
 * rather than fail loudly.
 */
function registerUserRoutes(app: {
  get: (path: string, handler: (c: UserContext) => Promise<Response>) => unknown;
  post: (path: string, handler: (c: UserContext) => Promise<Response>) => unknown;
  patch: (path: string, handler: (c: UserContext) => Promise<Response>) => unknown;
  delete: (path: string, handler: (c: UserContext) => Promise<Response>) => unknown;
}): void {
  app.get('/user/libraries', listLibraries);
  app.post('/user/libraries', createLibrary);
  app.patch('/user/libraries/:id', updateLibrary);
  app.delete('/user/libraries/:id', deleteLibrary);
  app.post('/user/libraries/:id/probe', probeLibrary);
  app.post('/user/libraries/:id/scan', startScan);
  app.get('/user/libraries/:id/scan', scanStatus);
  app.post('/user/libraries/:id/scan/step', stepScan);
  app.post('/user/libraries/:id/enrich', startEnrich);
  app.get('/user/libraries/:id/enrich', enrichStatus);
  app.post('/user/libraries/:id/enrich/step', stepEnrich);

  /**
   * The Danger Zone, registered after the library routes so `/user/libraries/:id/index/drop`
   * cannot be shadowed by a narrower `/user/libraries/:id/...` route registered later. It is
   * the **last** of the library-shaped paths and not a sibling of them: `index/drop` sits one
   * segment deeper than `:id`, so the order is what keeps a future `POST /user/libraries/:id/x`
   * from silently capturing it.
   */
  registerIndexDropRoutes(app);

  // Registered **after** the library and user routes, and the order matters: `/user/import/:id`
  // would otherwise shadow `/user/import/sources` if it were registered first, and a route table
  // where one entry silently captures another's is one nothing tests.
  registerImportRoutes(app);
}

export { registerUserRoutes };
