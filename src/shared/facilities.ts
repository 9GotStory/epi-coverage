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

/** A Facility Code is 5 digits, so a code that lost a leading zero is no Facility Code. */
export const facilityCodeSchema = z.string().regex(/^\d{5}$/);

/** `PUT /api/facilities/:hoscode`: adds the Facility, or renames it and puts it in use. */
export const facilityEntrySchema = z.object({ hosname: z.string().trim().min(1) });

export type FacilityEntry = z.infer<typeof facilityEntrySchema>;

/** `PATCH /api/facilities/:hoscode`: puts the Facility in use or out of use. */
export const facilitySwitchSchema = z.object({ is_active: z.boolean() });

export type FacilitySwitch = z.infer<typeof facilitySwitchSchema>;
