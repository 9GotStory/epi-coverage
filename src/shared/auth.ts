import { z } from 'zod';

/** The Roles, `CONTEXT.md` §35. */
export const roleSchema = z.enum(['user', 'admin', 'superadmin']);

/** The signed-in User as the browser sees it. Only an `approved` account ever has a Session. */
export const sessionUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  /** An identifier with leading zeroes, never a number. */
  hoscode: z.string(),
  /** `null` when the stored value is not a Role: it grants nothing. */
  role: roleSchema.nullable(),
});

export type SessionUser = z.infer<typeof sessionUserSchema>;

/** `GET /api/session`. `user` is `null` when the browser sent no Session; a refused Session is a 401. */
export const sessionAnswerSchema = z.object({ user: sessionUserSchema.nullable() });

export type SessionAnswer = z.infer<typeof sessionAnswerSchema>;

/** Why a sign-in ended without a Session. The Worker sends one to `/login` as `?signin=`. */
export const signInProblemSchema = z.enum([
  /** Approval Status `rejected`. */
  'rejected',
  /** A stored value that is not an Approval Status. */
  'invalid_status',
  /** No account belongs to this Google account. */
  'unregistered',
  /** Too many sign-ins from one address. */
  'too_many',
  /** Anything else: cancelled at Google, a wrong state value, or Google refused. */
  'failed',
]);

export type SignInProblem = z.infer<typeof signInProblemSchema>;
