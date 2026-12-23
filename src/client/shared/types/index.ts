import type { z } from 'zod';
import type { roleSchema } from '@shared/auth';

export type { EpiRecord, InapplicableRule, VaccineStatus } from '@shared/vaccine/types';

export type UserRole = z.infer<typeof roleSchema>;
