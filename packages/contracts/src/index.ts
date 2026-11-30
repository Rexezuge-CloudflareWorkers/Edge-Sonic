/**
 * The `/user` endpoints the operator SPA and the worker share.
 *
 * Importable by both, so it holds zod schemas and `@rexezuge/contracts` definitions and nothing else. The
 * `/rest` Subsonic surface is a protocol for native clients and is deliberately **not** a contract: its
 * responses are XML or JSON envelopes assembled by `@edge-sonic/subsonic`, not a typed API of this app.
 *
 * Only the current user and the user-management group are contracts so far; the remaining `/user` routes are
 * listed in `docs/agents/contracts-todo.md`.
 */
export { currentUserSchema, userContract } from './user';
export type { CurrentUserResponse } from './user';
export { usersContract, userSummarySchema } from './users';
export type { UserSummaryResponse } from './users';
