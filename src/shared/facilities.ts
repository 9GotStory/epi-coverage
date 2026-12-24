import { z } from './zod';

export const facilitySchema = z.object({
  /** An identifier with leading zeroes, never a number. */
  hoscode: z.string(),
  hosname: z.string(),
  is_active: z.boolean(),
});

export type Facility = z.infer<typeof facilitySchema>;

/** `GET /api/facilities`. */
export const facilitiesAnswerSchema = z.object({ facilities: z.array(facilitySchema) });

export type FacilitiesAnswer = z.infer<typeof facilitiesAnswerSchema>;
