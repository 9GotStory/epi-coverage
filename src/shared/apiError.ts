import { z } from './zod';

/** The body of every error the Worker's API answers with. */
export const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});
