import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

/**
 * A Subsonic account. It never carries the password: the only place one is set is `createUser`, where it is
 * encrypted under the user key and never read back.
 */
const userSummarySchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string().nullable(),
  isAdmin: z.boolean(),
  isEnabled: z.boolean(),
  libraryIds: z.array(z.string()),
  createdAt: z.number(),
});

type UserSummaryResponse = z.infer<typeof userSummarySchema>;

const ok = z.object({ ok: z.literal(true) });

const usersContract = defineContract({
  listUsers: defineEndpoint({
    method: 'GET',
    path: '/user/users',
    summary: 'List Subsonic accounts',
    tags: ['users'],
    auth: 'access',
    response: z.object({ users: z.array(userSummarySchema) }),
  }),
  createUser: defineEndpoint({
    method: 'POST',
    path: '/user/users',
    summary: 'Create a Subsonic account',
    tags: ['users'],
    auth: 'access',
    body: z.object({
      username: z.string().trim().min(1).max(64),
      password: z.string().trim().min(1).max(256),
      email: z.string().max(256).nullable().optional(),
      isAdmin: z.boolean().optional(),
    }),
    status: 201,
    response: z.object({ id: z.string(), username: z.string() }),
    errors: { 409: 'The username is taken' },
  }),
  setUserEnabled: defineEndpoint({
    method: 'PATCH',
    path: '/user/users/:id/enabled',
    summary: 'Enable or disable a Subsonic account',
    tags: ['users'],
    auth: 'access',
    params: z.object({ id: z.string() }),
    // Anything but the literal `true` disables, exactly as the route always read it.
    query: z.object({ enabled: z.string().optional() }),
    response: ok,
  }),
  setUserLibraries: defineEndpoint({
    method: 'PATCH',
    path: '/user/users/:id/libraries',
    summary: 'Replace the libraries an account may read',
    tags: ['users'],
    auth: 'access',
    params: z.object({ id: z.string() }),
    body: z.object({ libraryIds: z.array(z.string()) }),
    response: ok,
    errors: { 404: 'Unknown library', 409: 'Too many libraries' },
  }),
  deleteUser: defineEndpoint({
    method: 'DELETE',
    path: '/user/users/:id',
    summary: 'Delete a Subsonic account',
    tags: ['users'],
    auth: 'access',
    params: z.object({ id: z.string() }),
    response: ok,
  }),
});

export { userSummarySchema, usersContract };
export type { UserSummaryResponse };
