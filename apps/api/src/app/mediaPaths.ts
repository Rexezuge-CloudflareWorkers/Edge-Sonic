/**
 * The three `/rest` endpoints that carry media, which a browser-based Subsonic client embeds cross-origin.
 *
 * `stream` and `download` are a `Range` passthrough to the origin (its `Content-Type` is never rewritten) and
 * `getCoverArt` is the artwork. They are the only paths whose `Cross-Origin-Resource-Policy` is relaxed, and the
 * kit relaxes it only for a `GET`/`HEAD` that answered 2xx or 304, so an error envelope and a 429 stay `same-origin`.
 *
 * A path the policy relaxes must not be `no-store`: the kit refuses an overlap. So `isSensitivePath` is the
 * `/rest` prefix **minus** these three, and these responses carry whatever `Cache-Control` the origin sent, which
 * is what a media element's seeking relies on. Every other `/rest` response, including a media request that failed,
 * keeps `no-store` (the error answers are built by the dispatcher with it set).
 */
const MEDIA_PATHS: readonly RegExp[] = [/^\/rest\/(?:stream|download|getCoverArt)(?:\.view|\.do)?$/];

function isMediaPath(path: string): boolean {
  return MEDIA_PATHS.some((pattern) => pattern.test(path));
}

/**
 * `no-store` for the whole `/rest` surface except media, and for a bare `/rest`.
 */
function isSensitivePath(path: string): boolean {
  return (path === '/rest' || path.startsWith('/rest/')) && !isMediaPath(path);
}

export { MEDIA_PATHS, isMediaPath, isSensitivePath };
