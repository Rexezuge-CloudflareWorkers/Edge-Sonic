import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

/**
 * The signed-in operator: the Access sign-in address and an opaque id of the answering worker instance.
 */
const currentUserSchema = z.object({
  email: z.string(),
  workerId: z.string(),
});

type CurrentUserResponse = z.infer<typeof currentUserSchema>;

const userContract = defineContract({
  getCurrentUser: defineEndpoint({
    method: 'GET',
    path: '/user/me',
    summary: 'Read the signed-in operator',
    tags: ['user'],
    auth: 'access',
    response: currentUserSchema,
  }),
});

export { currentUserSchema, userContract };
export type { CurrentUserResponse };
