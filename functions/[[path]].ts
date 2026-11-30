/**
 * Every non-asset request goes to the `edge-sonic` Worker, through the kit's Pages proxy.
 *
 * The Worker keys its rate limits on `CF-Connecting-IP` alone and refuses `X-Forwarded-For`, so this
 * proxy does not forward the client address in that header (`forwardClientIp: false`); `CF-Connecting-IP`
 * already crosses the service binding because the request's headers are copied.
 */
import { createPagesProxy } from '@rexezuge/tooling/functions/pages-proxy';

export const onRequest = createPagesProxy({ forwardClientIp: false });
