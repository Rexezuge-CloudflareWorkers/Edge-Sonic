/**
 * The user API transport, over the kit's client.
 *
 * Same-origin only, and no API base URL: the worker serves the SPA and the API from one origin, so the Cloudflare
 * Access session cookie rides along under the default `credentials: 'same-origin'`. There is no token in JavaScript.
 *
 * Every rejection is a `ServiceError` (`status`, `type`, a message already truncated), decoded by the kit from the
 * family's `{ Exception: { Type, Message } }` envelope. A markup body, such as an Access login page or a proxy's
 * error page, is treated as absent rather than quoted into a notice bar.
 *
 * The one thing kept here is the `/user` prefix the untyped helpers add, for the routes that are not contracts yet
 * (see `docs/agents/contracts-todo.md`); contract calls go through `userApi` and carry their own full paths.
 */
import { createApiClient, createContractClient } from '@rexezuge/web';
import { userContract, usersContract } from '@edge-sonic/contracts';
import type { QueryParams } from '@rexezuge/web';

const API_BASE = '/user';

// Resolved at call time, so a test that swaps `globalThis.fetch` is honoured.
const client = createApiClient((input, init) => fetch(input, init));

const userApi = createContractClient({ ...userContract, ...usersContract }, { apiClient: client });

function apiGet<T>(path: string, params?: QueryParams): Promise<T> {
  return client.get<T>(`${API_BASE}${path}`, params);
}

function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return client.post<T>(`${API_BASE}${path}`, body);
}

function apiPatch<T>(path: string, body?: unknown): Promise<T> {
  return client.patch<T>(`${API_BASE}${path}`, body);
}

function apiDelete<T>(path: string): Promise<T> {
  return client.delete<T>(`${API_BASE}${path}`);
}

export { client, userApi, apiGet, apiPost, apiPatch, apiDelete };
export { buildQuery } from '@rexezuge/web';
