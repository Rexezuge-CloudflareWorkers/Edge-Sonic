/**
 * The `/user` endpoints that are `@edge-sonic/contracts` definitions: the current operator and user management.
 *
 * Registered through the kit's `registerContract`, so the request is validated by the contract's zod schemas
 * (a malformed body is a `400`), the handler map is checked complete at compile time and at startup, and an
 * endpoint with no authenticated identity answers `401` rather than running. The SPA calls the same objects through
 * `createContractClient`, so the wire shapes are declared once.
 *
 * ### Who creates a Subsonic password
 *
 * `UserService.create` is the only place one is set, and it is written encrypted under the *user* key, never the
 * WebDAV key, so the frequently-read key cannot mint a streaming session. This module holds no key and no cipher.
 */
import { ConflictError, NotFoundError } from '@rexezuge/errors';
import { UUIDUtil } from '@rexezuge/shared';
import { Tokens } from '@edge-sonic/backend-services/composition';
import { userContract, usersContract } from '@edge-sonic/contracts';
import type { RawRoutes } from '@rexezuge/http/hono';
import { BaseRoute } from '../endpoints/BaseRoute';
import type { WorkerEnv } from '../endpoints/BaseRoute';

type Raw = RawRoutes<WorkerEnv['Bindings']>;

function registerContractRoutes(raw: Pick<Raw, 'registerContract'>): void {
  raw.registerContract(userContract, {
    getCurrentUser: (_input, c) => ({ email: c.get('AuthenticatedUserEmailAddress'), workerId: UUIDUtil.getRandomUUID() }),
  });

  raw.registerContract(usersContract, {
    listUsers: async (_input, c) => {
      const dao = await BaseRoute.getScope(c).get(Tokens.UserDAO)();
      const users = await dao.list();
      // Granted libraries are resolved per user. These are few enough that the N+1 is cheaper than a join, and the
      // user list is not a hot path.
      const grants = new Map<string, string[]>();
      for (const user of users) grants.set(user.id, await dao.listLibraryIds(user.id));
      return {
        users: users.map((user) => ({
          id: user.id,
          username: user.username,
          email: user.email,
          isAdmin: user.is_admin === 1,
          isEnabled: user.is_enabled === 1,
          libraryIds: grants.get(user.id) ?? [],
          createdAt: user.created_at,
        })),
      };
    },
    createUser: async ({ body }, c) => {
      const created = await BaseRoute.getScope(c)
        .get(Tokens.UserService)
        .create({ username: body.username, password: body.password, email: body.email ?? null, isAdmin: body.isAdmin === true });
      return { id: created.id, username: created.username };
    },
    setUserEnabled: async ({ params, query }, c) => {
      await (await BaseRoute.getScope(c).get(Tokens.UserDAO)()).setEnabled(params.id, query.enabled === 'true');
      return { ok: true as const };
    },
    setUserLibraries: async ({ params, body }, c) => {
      const scope = BaseRoute.getScope(c);
      const config = scope.get(Tokens.AppConfig);
      if (body.libraryIds.length > config.getMaxLibraries()) {
        throw new ConflictError(`A user may be granted at most ${config.getMaxLibraries()} libraries.`);
      }
      // Every id is checked before any write. Without this the insert fails on a foreign key, which surfaces as a
      // 500: an answer that says the *server* is broken when the request was simply wrong.
      const known = new Set((await scope.get(Tokens.LibraryService).listAll()).map((library) => library.id));
      const unknown = body.libraryIds.filter((libraryId) => !known.has(libraryId));
      if (unknown.length > 0) {
        throw new NotFoundError(`Unknown librar${unknown.length === 1 ? 'y' : 'ies'}: ${unknown.join(', ')}`);
      }
      await (await scope.get(Tokens.UserDAO)()).setLibraryGrants(params.id, body.libraryIds);
      return { ok: true as const };
    },
    deleteUser: async ({ params }, c) => {
      await (await BaseRoute.getScope(c).get(Tokens.UserDAO)()).delete(params.id);
      return { ok: true as const };
    },
  });
}

export { registerContractRoutes };
