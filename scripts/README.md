# scripts/

What is left here is repo-specific. Every generic gate is a `rexezuge` subcommand from `@rexezuge/cli`
(`god-files`, `locales validate`, `migrations verify|lock`, `spa-shell ensure|verify`, `prepare-wrangler`, `init-secrets`,
`backup d1 ...`), run from `package.json` and from the SDK's reusable workflows. The copies that used to live here were
deleted when the repo adopted the kit.

| File                       | Purpose                                                                                              |
| -------------------------- | ---------------------------------------------------------------------------------------------------- |
| `compare-reference.ts`     | An operator tool for comparing this server's answers against a reference Subsonic deployment.        |
| `god-files.allowlist.json` | The files already over 300 lines, so `rexezuge god-files` reports only what is new. It only shrinks. |
| `split-shared-imports.py`  | A one-shot codemod from an earlier adoption, kept for the history of what it rewrote.                |

Both TypeScript and the allowlist are covered by `pnpm run lint` and `pnpm run typecheck:scripts`.

After adding a migration, `pnpm run migrations:lock` records it (`rexezuge migrations lock`). It is add-only for incremental
migrations and refreshes the squashed baseline, so it will not adopt the new digest of one that has already been applied, and
there is no `--force`, deliberately.

There is no committed `wrangler.jsonc` in a deployment. `rexezuge prepare-wrangler` creates it from
`apps/api/wrangler.template.jsonc`, and fails when a `WRANGLER_JSONC` override does not cover every binding, Durable Object,
migration class, cron and var the template declares.
