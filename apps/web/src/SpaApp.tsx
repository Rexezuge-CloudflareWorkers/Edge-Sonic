/**
 * SPA composition root.
 *
 * Deliberately tiny: the hook slices (`useCurrentUser`, `useSpaLanguage`,
 * `useNotice`), the header and notice chrome, and the route switch. No data
 * fetching lives here and none lives in the router either — each view owns its
 * own loading, so the shell never decides what "ready" means for content it
 * cannot see.
 */
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AppHeader } from './components/layout/AppHeader';
import { NoticeBar, useCurrentUser, useNotice, useSpaLanguage } from '@rexezuge/web';
import { LocalizedCurrentUserGate } from '@rexezuge/web/i18n';
import { SpaViewRouter } from './components/layout/SpaViewRouter';
import { client } from './lib/api';
import { spaI18n } from './i18n';
import type { CurrentUser } from './types';
import { clearSignInAttempt } from './lib/signInLoop';

function SpaApp() {
  const { t } = useTranslation();
  const { notice, showNotice } = useNotice();
  const me = useCurrentUser<CurrentUser>(client);
  const { user } = me;
  const status = me.error?.status;
  // Only a 401 or 403 means "not signed in". Any other failure (a 503, a dropped connection) is "we could not
  // find out", which the kit's gate renders as a retry rather than sending a signed-in operator to Access.
  const couldNotFindOut = me.error !== null && status !== 401 && status !== 403;
  const authorized = me.loading ? null : user !== null;

  // Cleared once a session exists, so a later expiry is an ordinary signed-out visit
  // rather than a page claiming the Access configuration is broken. In an effect rather
  // than during render because `clearSignInAttempt` touches `sessionStorage` — a read
  // during render is the kind of side effect that makes a component unsafe to render
  // twice, and the value it would read is not needed until after commit anyway.
  useEffect(() => {
    if (authorized === true) clearSignInAttempt();
  }, [authorized]);
  // Return value intentionally unused: with a single locale there is no
  // selector to wire, but the slice still owns detection precedence and the
  // `<html lang>` sync — the shape a second locale plugs into, not a rewrite.
  useSpaLanguage({
    supported: spaI18n.supported,
    storageKey: spaI18n.storageKey,
    fallbackLanguage: spaI18n.fallback,
    runtime: spaI18n,
  });

  if (couldNotFindOut) return <LocalizedCurrentUserGate state={me}>{() => null}</LocalizedCurrentUserGate>;

  return (
    <div className="min-h-screen bg-[var(--color-surface-base)] text-[var(--color-text-primary)]">
      {/*
        The header renders before the session resolves, and `signedIn` is therefore
        `false` for those frames — which is why it takes `authorized !== null` rather
        than `authorized === true`. See the nav note in `AppHeader`: `userEmail`
        alone cannot tell "still loading" from "signed out", and a signed-in operator
        getting a flash of chrome-free header on every load is worse than a signed-out
        visitor seeing links that lead to a sign-in gate.
      */}
      <AppHeader userEmail={user?.email ?? null} signedIn={authorized} />
      {notice !== null && (
        <NoticeBar notice={notice} statusLabels={{ success: t('common.success', 'Success'), error: t('common.error', 'Error') }} />
      )}
      <SpaViewRouter authorized={authorized} showNotice={showNotice} />
    </div>
  );
}

export { SpaApp };
export default SpaApp;
