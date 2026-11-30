/**
 * The SPA's i18n bootstrap, over the kit's `createSpaI18n`.
 *
 * English is the only shipped bundle; a second one is a directory under `locales/` and one tag in `supported`.
 * Tag resolution (`en-GB` to `en`), the stored-then-browser detection precedence and the lazy bundle loading
 * are the kit's.
 */
import { bundlesByTag, createSpaI18n } from '@rexezuge/web/i18n';
import en from './locales/en/translation.json';

export const spaI18n = createSpaI18n({
  supported: ['en'],
  fallback: 'en',
  resources: { en },
  // A static glob, so Vite emits one chunk per locale instead of a variable dynamic import.
  loaders: bundlesByTag(import.meta.glob('./locales/*/translation.json')),
  storageKey: 'edge-sonic-user-lng',
});

/**
 * `t` bound to the app's instance, for modules that translate outside a hook.
 */
export const { t } = spaI18n;
