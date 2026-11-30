# `/user` endpoints still to move onto contracts

`packages/contracts` (`@edge-sonic/contracts`) holds the endpoints the SPA and the worker share: `GET /user/me` and the
five user-management endpoints (`usersContract`). They are registered with the kit's `registerContract` in
`apps/api/src/user/contractRoutes.ts` and called from the SPA through `createContractClient` (`apps/web/src/lib/api.ts`).

The `/rest` Subsonic endpoints are a protocol for native clients and are **not** contracts and will not be.

The rest of the operator API is still hand-registered on the raw Hono app (`apps/api/src/user/routes.ts`,
`importRoutes.ts`, `indexDropRoutes.ts`), with hand-copied wire types in `apps/web/src/libraryTypes.ts` and `userTypes.ts`.
Move them one group at a time; each move replaces a handler's `readJson` / `requireString` with a zod body and deletes the
matching SPA type:

| Group          | Endpoints                                                                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Libraries (11) | `GET/POST /user/libraries`, `PATCH/DELETE /user/libraries/:id`, `POST .../probe`, `GET/POST .../scan`, `POST .../scan/step`, `GET/POST .../enrich`, `POST .../enrich/step` |
| Index drop (3) | `GET /user/index/stats`, `POST /user/index/drop`, `POST /user/libraries/:id/index/drop`                                                                                    |
| Import (6)     | `GET/POST /user/import/sources`, `DELETE /user/import/sources/:id`, `GET/POST /user/import`, `GET /user/import/:id`                                                        |

The library list's response is the large one (`LibrarySummary`, with its nullable scan and enrichment overlays); its schema is
the reason this group was left: the TypeScript types carry the reasoning for each nullable field, and a zod schema has to
carry it too. A contract cannot declare a `201` today for `POST /user/libraries` without `status: 201`, which the kit supports.
