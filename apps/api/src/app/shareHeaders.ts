/**
 * The share page's own policy, applied on top of the kit's.
 *
 * A share page renders attacker-controlled filenames on a public URL and needs no script, style or image, so its policy
 * is the tightest one the product can send: everything denied, no base tag, no form target, no framing. The share URL is
 * a capability, so it must not travel onward in a `Referer` either.
 *
 * The kit's security headers run in its own outermost middleware, **after** `next()`, so a header set by a route or a
 * hook is overwritten by the kit's HTML policy (`default-src 'self'`) and `same-origin` referrer policy. The only place
 * that wins is outside the app, on the final response, which is why `EdgeSonicWorker.onRequest` calls this on what
 * `app.fetch` returned. It touches `/share` and `/share/*` only; every other path keeps the kit's policy.
 *
 * TODO(sdk): kit 1.22's `securityHeaders.paths` cannot replace this and stays unadopted. Its CSP is applied only to a
 * `text/html` response and never on a `sensitivePaths` match, and `/share` is both: the 404 here is `text/plain`, the
 * audio stream is not HTML, and the path must stay sensitive for `Cache-Control: no-store`. Adopting it would drop the CSP
 * from those responses, which changes the headers. Proposed fix: a rule option such as `contentSecurityPolicy` with
 * `appliesTo: 'any'` that is allowed on a sensitive path because it only tightens (a stricter CSP is not a weakening).
 */
const SHARE_CONTENT_SECURITY_POLICY = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function isSharePath(pathname: string): boolean {
  return pathname === '/share' || pathname.startsWith('/share/');
}

function withShareHeaders(request: Request, response: Response): Response {
  if (!isSharePath(new URL(request.url).pathname)) return response;
  // A copy, because a response out of `fetch` (a passthrough from the origin) may have immutable headers.
  const copy = new Response(response.body, response);
  copy.headers.set('Content-Security-Policy', SHARE_CONTENT_SECURITY_POLICY);
  copy.headers.set('Referrer-Policy', 'no-referrer');
  return copy;
}

export { SHARE_CONTENT_SECURITY_POLICY, isSharePath, withShareHeaders };
