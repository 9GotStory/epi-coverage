import { z } from './zod';

/** A Facility that a person can register into. */
export const registrationFacilitySchema = z.object({
  /** An identifier with leading zeroes, never a number. */
  hoscode: z.string(),
  hosname: z.string(),
});

export type RegistrationFacility = z.infer<typeof registrationFacilitySchema>;

/**
 * `GET /api/registration`. `registration` is `null` unless this browser has just signed in with a Google
 * account that has no account here.
 */
export const registrationAnswerSchema = z.object({
  registration: z.object({ facilities: z.array(registrationFacilitySchema) }).nullable(),
});

export type RegistrationAnswer = z.infer<typeof registrationAnswerSchema>;

/** `POST /api/registration`. The Facility is all a person says; who they are comes from Google. */
export const registrationRequestSchema = z.object({ hoscode: z.string() });

export type RegistrationRequest = z.infer<typeof registrationRequestSchema>;
