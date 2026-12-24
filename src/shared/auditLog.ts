import { z } from './zod';

/** One event of the Audit Log (`CONTEXT.md` §32) as an administrator sees it. */
export const auditEventSchema = z.object({
  log_id: z.string(),
  /** Who did it. */
  email: z.string(),
  action: z.string(),
  details: z.string(),
  timestamp: z.string(),
});

export type AuditEvent = z.infer<typeof auditEventSchema>;

/** `GET /api/audit-log`, newest first. */
export const auditLogAnswerSchema = z.object({ events: z.array(auditEventSchema) });

export type AuditLogAnswer = z.infer<typeof auditLogAnswerSchema>;
