/**
 * Turning a thrown value into a Subsonic error.
 *
 * `/rest/*` always answers a `<subsonic-response status="failed">` with a numeric `code`: a client that
 * receives an `Exception` body shows "server error" instead of "wrong password", because Subsonic clients
 * branch on the envelope, not the status. The `/user/*` surface speaks the family's `{Exception}` envelope and is
 * mapped by the kit (`createApiApp`'s error boundary), not here.
 *
 * A 5xx is masked: the cause is logged and the client learns nothing, because a D1 error names tables and columns.
 */
import { ConflictError, DatabaseError, NotFoundError, ServiceError, UnauthorizedError } from '@rexezuge/errors';
import { isD1DailyLimitError } from '@rexezuge/d1';

import { ErrorSanitizationUtil } from '@rexezuge/shared';
import { createLogger } from '@edge-sonic/backend-runtime/logger';

const logger = createLogger('ErrorMapper');
import { ErrorCode, isSubsonicError, SubsonicError } from '@edge-sonic/subsonic';

/**
 * Map any thrown value to a `SubsonicError`.
 *
 * A `DatabaseError` becomes `code=0` with a **generic** message. D1 errors carry
 * table and column names, so echoing one discloses the schema to an unauthenticated
 * caller; the cause is logged and the client learns nothing. Every other 5xx is
 * masked the same way.
 */
function toSubsonicError(error: unknown): SubsonicError {
  if (isSubsonicError(error)) return error;
  if (error instanceof DatabaseError) {
    logger.error('Database error during a Subsonic request:', ErrorSanitizationUtil.sanitizeErrorForLogging(error));
    const spentAllowance = d1AllowanceSentence(error);
    return spentAllowance === null ? new SubsonicError(ErrorCode.Generic) : new SubsonicError(ErrorCode.Generic, spentAllowance);
  }
  if (error instanceof ServiceError) {
    // The 4xx service errors have a direct protocol counterpart, and collapsing them
    // all to `code=0` loses the one distinction a client acts on: "this does not
    // exist" and "you may not have this" are different answers, and a client that
    // cannot tell them apart retries forever or gives up immediately.
    //
    // `UnauthorizedError` is deliberately **not** mapped to `code=40`. That code means
    // "wrong Subsonic credential", and a service-level authorization failure is a
    // different thing — a request authenticated fine and was then refused. Reporting it
    // as 40 sends a user with valid credentials to re-enter their password.
    if (error instanceof NotFoundError) return new SubsonicError(ErrorCode.NotFound, error.message);
    if (error instanceof UnauthorizedError) return new SubsonicError(ErrorCode.NotAuthorized, error.message);
    if (error instanceof ConflictError) return new SubsonicError(ErrorCode.Generic, error.message);
    if (error.status < 500) {
      return new SubsonicError(ErrorCode.Generic, error.message);
    }
    logger.error('Service error during a Subsonic request:', ErrorSanitizationUtil.sanitizeErrorForLogging(error));
    return new SubsonicError(ErrorCode.Generic);
  }
  logger.error('Unhandled error during a Subsonic request:', ErrorSanitizationUtil.sanitizeErrorForLogging(error));
  return new SubsonicError(ErrorCode.Generic);
}

/**
 * The sentence for a spent D1 daily allowance, or `null` for any other fault.
 *
 * Shared by both dialects because both are answering the same operator or listener with the same
 * fact, and two spellings of it would be free to disagree about what time it ends — which is the
 * one part of the answer somebody acts on. It is also safe to say out loud where the masking rule
 * is not: the message names no table, no column and no schema. It states a platform limit and the
 * hour it resets, both of which the caller could learn from the console and neither of which
 * discloses anything about this deployment.
 *
 * `503` rather than `500` on the user surface because it is the honest class: the service is
 * temporarily unable to answer, it is not broken, and a client that distinguishes them should not
 * be told the second. The Subsonic envelope has no code for "try later" and keeps `code=0` with
 * the sentence attached, because its clients render the message and nothing else.
 */
function d1AllowanceSentence(error: unknown): string | null {
  const limit = isD1DailyLimitError(error);
  if (!limit) return null;
  return `This server's D1 account has exceeded its free tier daily row ${limit.kind} limit, so D1 is refusing queries. Queries resume at 00:00 UTC and the scan resumes itself.`;
}

export { toSubsonicError, d1AllowanceSentence };
