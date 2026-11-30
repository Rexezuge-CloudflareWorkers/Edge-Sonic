/**
 * User and session calls against `/user/*`, through the shared contracts.
 *
 * The only module besides `libraryService` that knows a request shape. Views call these; `lib/api.ts` owns the
 * transport.
 */
import { userApi } from '../lib/api';
import type { UserSummary } from '../types';

export const listUsers = async (): Promise<{ users: UserSummary[] }> => await userApi.listUsers();

export const createUser = (body: {
  username: string;
  password: string;
  email?: string;
  isAdmin?: boolean;
}): Promise<{ id: string; username: string }> => userApi.createUser({ body });

export const setUserEnabled = (id: string, enabled: boolean): Promise<{ ok: true }> =>
  userApi.setUserEnabled({ params: { id }, query: { enabled: String(enabled) } });

export const setUserLibraries = (id: string, libraryIds: string[]): Promise<{ ok: true }> =>
  userApi.setUserLibraries({ params: { id }, body: { libraryIds } });

export const deleteUser = (id: string): Promise<{ ok: true }> => userApi.deleteUser({ params: { id } });
