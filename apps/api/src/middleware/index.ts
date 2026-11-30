/**
 * The middleware barrel. What the kit's `createApiApp` does not own is the request scope.
 *
 * Authentication, the security headers, the rate limits and the hardening guards are the kit's; the rules that
 * configure them are in `../app`.
 */
export { scopeMiddleware } from './scopeMiddleware';
