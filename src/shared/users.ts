import { roleSchema } from './auth';
import { unlessEmpty, z } from './zod';

/** The Approval Statuses, `CONTEXT.md` §34. */
export const approvalStatusSchema = z.enum(['pending', 'approved', 'rejected']);

/** A User as an administrator sees it. */
export const userAccountSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  /** An identifier with leading zeroes, never a number. */
  hoscode: z.string(),
  /** The stored value, which may be no Role (`CONTEXT.md` §35). */
  role: z.string(),
  /** The stored value, which may be no Approval Status (`CONTEXT.md` §34). */
  status: z.string(),
});

export type UserAccount = z.infer<typeof userAccountSchema>;

/** `GET /api/users`. */
export const usersAnswerSchema = z.object({ users: z.array(userAccountSchema) });

export type UsersAnswer = z.infer<typeof usersAnswerSchema>;

/** `PATCH /api/users/:id`. A field that is not sent, or empty, stays as it is (docs/features.md §1). */
export const userChangeSchema = z.object({
  status: unlessEmpty(approvalStatusSchema),
  role: unlessEmpty(roleSchema),
  hoscode: unlessEmpty(z.string()),
});

export type UserChange = z.infer<typeof userChangeSchema>;
