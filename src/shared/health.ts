import { z } from 'zod';

export const healthStatusSchema = z.object({
  status: z.literal('ok'),
  environment: z.enum(['local', 'staging', 'production']),
  database: z.literal('connected'),
});

export type HealthStatus = z.infer<typeof healthStatusSchema>;
