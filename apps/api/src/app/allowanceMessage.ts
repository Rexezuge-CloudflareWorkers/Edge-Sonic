/**
 * The operator's sentence for a spent D1 daily allowance.
 *
 * The kit maps a spent allowance to `503 ServiceUnavailable` with `Retry-After` until the reset, and that status is
 * right. Its message is the kit's generic one, though, and on this surface the sentence is the whole content of the
 * failure: `/user` is what an operator opens to learn *why* the product is down, and "the server is unable to handle
 * the request" sends them to debug a database that is fine and merely refusing queries until 00:00 UTC. So the
 * message is replaced, after the kit has decided the status and headers, with the sentence that names the limit and
 * the hour it resumes. It states a platform limit and discloses nothing of the schema.
 */
import { isD1DailyLimitError } from '@rexezuge/d1';
import type { FamilyMiddleware } from '@rexezuge/http/hono';
import { d1AllowanceSentence } from '@edge-sonic/backend-services/errors';

const allowanceMessage: FamilyMiddleware<Cloudflare.Env> = async (c, next) => {
  await next();
  const error: unknown = c.error;
  if (error === undefined || isD1DailyLimitError(error) === null || c.res.status !== 503) return;
  const sentence = d1AllowanceSentence(error);
  if (sentence === null) return;
  const body = await c.res.clone().json<{ Exception?: { Type?: string; Message?: string } }>();
  const headers = new Headers(c.res.headers);
  headers.delete('content-length');
  c.res = Response.json({ Exception: { Type: body.Exception?.Type ?? 'ServiceUnavailable', Message: sentence } }, { status: 503, headers });
};

export { allowanceMessage };
