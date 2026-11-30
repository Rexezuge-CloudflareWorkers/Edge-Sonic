/**
 * The error dialects of the surfaces that do not speak the family's `{ Exception }` envelope.
 *
 * ### `/rest`: a Subsonic client parses the envelope and nothing else
 *
 * The dispatcher answers every protocol failure itself, inside `dispatchRest`. What reaches the kit's own error
 * boundary is what the dispatcher never sees: a rate-limit 429, a method guard 405, a body-size 413, a throw in
 * a hook. The kit keeps the status and the `Allow` / `Retry-After` headers for those, and this shape supplies the
 * **body**, so a native client still receives a `<subsonic-response status="failed">` it can render. A
 * `NotFound` is `code=70`, as everywhere on this surface; every other failure is `code=0` with the kit's message.
 * `Unauthorized` is never `code=40`: that code means "wrong Subsonic credential", and a kit-level rejection is not one.
 *
 * The body follows the client's `f` query parameter, read from the request context the kit hands `toBody`: `f=json`
 * is answered as Subsonic JSON (`{ "subsonic-response": { status: "failed", ... } }`), everything else (no `f`, `xml`,
 * `jsonp`, an unknown value) as XML, the protocol default. A form-encoded `POST` carries `f` in its body, which a shape
 * never sees, so such a request gets the XML default; and `jsonp` is XML too because the kit has no way to wrap a
 * callback around an error body.
 *
 * ### `/share`: a person in a browser
 *
 * A share link is opened by a visitor, so its failures are a plain-text document rather than either JSON dialect.
 */
import { errorDocument, escapeXml } from '@rexezuge/http';
import type { ErrorBoundaryOptions } from '@rexezuge/http/hono';
import { API_BASE_PATH, DEFAULT_FORMAT, ErrorCode, SubsonicError, errorEnvelopeBody } from '@edge-sonic/subsonic';
import type { ResponseFormat } from '@edge-sonic/subsonic';

type ErrorShapes = NonNullable<ErrorBoundaryOptions['shapes']>;

function subsonicBody(error: { type: string; message: string }, format: ResponseFormat = DEFAULT_FORMAT): string {
  const code = error.type === 'NotFound' ? ErrorCode.NotFound : ErrorCode.Generic;
  return errorEnvelopeBody(new SubsonicError(code, error.message), { format });
}

const ERROR_SHAPES: ErrorShapes = [
  {
    match: `${API_BASE_PATH}/*`,
    toBody: (error, request) =>
      request.url.searchParams.get('f') === 'json'
        ? (JSON.parse(subsonicBody(error, 'json')) as Record<string, unknown>)
        : errorDocument(subsonicBody(error), 'application/xml'),
  },
  {
    match: '/share/*',
    toBody: (error) => errorDocument(escapeXml(error.message), 'text/plain'),
  },
];

export { ERROR_SHAPES, subsonicBody };
