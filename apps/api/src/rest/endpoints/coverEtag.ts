/**
 * Cache policy and validators for `getCoverArt` responses.
 *
 * A real picture may be cached by clients and shared caches for a day: the bytes
 * are the file's own, and the KV key already goes stale when the file does. The
 * placeholder gets the opposite — it is a *valid* image, so a client that caches
 * it draws a transparent pixel and never re-asks, and it is served on transient
 * failures too (a slow cold extraction, an origin hiccup), not only for albums
 * that genuinely have no art. Measured on a live track whose embedded picture
 * needs a second range fetch: 5.8 s cold against 1.4 s warm, so the first-ever
 * request is exactly the one likeliest to fail or time out in the client.
 * Caching that answer for 24 h turned one slow first load into a permanently
 * blank cover while the server returned the real JPEG. `no-store` costs little:
 * an album with no art at all is still answered from the negative KV entry, so
 * the repeat cost is a cache read, not a probe of the origin.
 */
const ART_CACHE_CONTROL = 'public, max-age=86400';
const PLACEHOLDER_CACHE_CONTROL = 'no-store';

/**
 * A strong validator for bytes this server holds whole: the SHA-256 of the image.
 *
 * Native `crypto.subtle`, not the pure-JS digest in `subsonic`: that one exists
 * because song ids must derive synchronously inside scan loops, and hashing a
 * 185 KB picture through it on every cover request is CPU a Free-plan invocation
 * does not have spare. Subtle digest is the platform's own primitive.
 */
async function etagFor(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data.slice().buffer);
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `"sha256-${hex}"`;
}

/**
 * Whether an `If-None-Match` header names `etag`, weak prefixes and `*` included.
 */
function ifNoneMatchMatches(header: string | null, etag: string): boolean {
  if (header === null) return false;
  return header.split(',').some((candidate) => {
    const value = candidate.trim();
    return value === '*' || value === etag || value === `W/${etag}`;
  });
}

/**
 * A `304` for a matched validator, carrying the same cache policy the `200` would.
 * Revalidation is what makes a client cache safe to keep: the placeholder is
 * `no-store`, so a client must re-ask — and re-asking with the validator it was
 * given costs a header round trip instead of the picture.
 */
function notModified(etag: string, cacheControl: string): Response {
  return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': cacheControl } });
}

export { ART_CACHE_CONTROL, PLACEHOLDER_CACHE_CONTROL, etagFor, ifNoneMatchMatches, notModified };
