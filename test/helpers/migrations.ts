/**
 * Reading the migration directory, and knowing which part of it is locked.
 *
 * ### Why the directory, and not one file
 *
 * `test/schema.int.test.ts` used to `exec` a hardcoded `0001_edge_sonic_init.sql`. A
 * test that names one file cannot tell **a new migration** from **an edit to an old
 * one** — the two produce identical bytes on the database it is building — so it went
 * on passing through a schema change that never reached production. Reading the
 * directory and applying every file in order is what makes the suite model what
 * Wrangler does.
 *
 * ### Why the lock, and why it is not reimplemented here

D1 records applied migrations by *filename* in `d1_migrations`, so a migration
that has run is skipped on every later `wrangler d1 migrations apply` — silently.
An applied migration is therefore immutable in fact while being an ordinary text
file in appearance. The fact the deployment depends on — which files have already
been applied — is recorded in `migrations/migrations.lock.json` and asserted, by
the kit's own `verifyMigrations`: the one implementation `rexezuge migrations
verify` (the CI gate) also runs, so this suite and CI cannot disagree about drift.
*/
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { verifyMigrations } from '@rexezuge/tooling/src/scripts/verify-migrations';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations', import.meta.url));

/**
 * Every migration file, in the order Wrangler applies them.
 *
 * Sorted by filename, because that is how Wrangler orders a migrations directory,
 * and a test that builds the schema in a different order than production is a test
 * that can pass on a schema production never had.
 */
function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

/**
 * The SQL of every migration, in order — what a fresh database is built from.
 */
function migrationSql(): string {
  return migrationFiles()
    .map((name) => readFileSync(fileURLToPath(new URL(`../../migrations/${name}`, import.meta.url)), 'utf8'))
    .join('\n');
}

/**
 * One migration file's SQL, by name.
 *
 * Separate from `migrationSql()` because the two answer different questions, and conflating
 * them is what makes a rule look universal when it is not. `migrationSql()` is "what does a
 * fresh database become" — every file, in apply order. This is "what does *this* file say",
 * which is what an assertion scoped to one file needs: reading the joined set to assert
 * something about a single member asserts against all the others too.
 */
function migrationSqlOf(name: string): string {
  return readFileSync(fileURLToPath(new URL(`../../migrations/${name}`, import.meta.url)), 'utf8');
}

/**
 * Every way the repository and the lock disagree, as the kit phrases them. Empty when they agree.
 *
 * Read-only: `verifyMigrations` without `write` never touches the lock.
 */
function migrationProblems(): string[] {
  return verifyMigrations(MIGRATIONS_DIR).problems.map((entry) => entry.problem);
}

export { MIGRATIONS_DIR, migrationFiles, migrationSql, migrationSqlOf, migrationProblems };
