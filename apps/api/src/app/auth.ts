/**
 * Cloudflare Access for the **user API only**, through the kit's `accessAuth`.
 *
 * `/rest/*` does not come through here: a Subsonic client can only present `u`/`t`/`s`, so it is authenticated by
 * `SubsonicAuthService` against the `users` table. Keeping the two identity systems separate is a security
 * property: an operator's Access identity must not double as a streaming credential, or "who can administer the
 * server" and "who can stream the music" become one question.
 *
 * Every route under `/user/*` is an operator action, so authentication is the whole authorization model: the
 * Access application is the boundary. The operator's sign-in address is the account key (`ownerId`), exactly as
 * before the kit's `accessAuth` replaced the local verifier.
 *
 * The bypass is an **allow-list** decision made by `AppConfiguration.isBypassAllowed()` (development, dev, local,
 * test), never `!== 'production'`: a deny-list would enable it for `staging` and a misspelled `prodcution`.
 */
import { AppConfiguration } from '@edge-sonic/backend-runtime/config';
import { accessAuth } from '@rexezuge/http/hono';

function userAccessAuth() {
  return accessAuth<Cloudflare.Env>({
    teamDomain: (env) => AppConfiguration.fromEnv(env).getTeamDomain() ?? undefined,
    policyAud: (env) => AppConfiguration.fromEnv(env).getPolicyAud() ?? undefined,
    devBypass: (env) => {
      const config = AppConfiguration.fromEnv(env);
      return { allowed: config.isBypassAllowed(), email: config.getDevAuthEmail() ?? undefined };
    },
    demo: (env) => {
      const config = AppConfiguration.fromEnv(env);
      return { enabled: config.isDemoMode(), email: config.getDemoUserEmail() };
    },
    resolveUserId: (email) => Promise.resolve(email.trim().toLowerCase()),
  });
}

export { userAccessAuth };
