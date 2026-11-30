/**
 * The kit's `errors.dailyLimit` detector, carrying the operator's sentence for a spent D1 daily allowance.
 *
 * The kit maps a spent allowance to `503 ServiceUnavailable` with `Retry-After` until the reset, and that status is
 * right. Its catalog message is generic, though, and on this surface the sentence is the whole content of the failure:
 * `/user` is what an operator opens to learn *why* the product is down, and "the server is unable to handle the
 * request" sends them to debug a database that is fine and merely refusing queries until 00:00 UTC. So the detector
 * answers `{ resetsAt, message }` and the kit exposes the message on the 503, after it has decided the status and the
 * headers. The sentence names the limit and the hour it resumes, states a platform limit and discloses nothing of the
 * schema; it is the one `toSubsonicError` already uses on `/rest`.
 */
import { isD1DailyLimitError } from '@rexezuge/d1';
import { d1AllowanceSentence } from '@edge-sonic/backend-services/errors';

function dailyLimit(error: unknown): { resetsAt: number; message: string } | null {
  const limit = isD1DailyLimitError(error);
  const message = d1AllowanceSentence(error);
  return limit === null || message === null ? null : { resetsAt: limit.resetsAt, message };
}

export { dailyLimit };
