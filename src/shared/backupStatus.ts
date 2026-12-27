import { z } from './zod';

/** Where a backup can fail, in this order. After `delete_old_backups` the new file is there all the same. */
export const backupStepSchema = z.enum(['read_database', 'write_file', 'delete_old_backups']);

export type BackupStep = z.infer<typeof backupStepSchema>;

/** When the latest backup was made that can be restored. */
const last_backup = z.string();

/** `GET /api/backup-status`, for a superadmin (Issue #302). */
export const backupStatusSchema = z.discriminatedUnion('state', [
  /** This environment makes no backups. */
  z.object({ state: z.literal('none') }),
  /** No backup yet, and none has been missed. */
  z.object({ state: z.literal('waiting') }),
  z.object({ state: z.literal('ok'), last_backup }),
  /** The latest run failed. */
  z.object({
    state: z.literal('failed'),
    step: backupStepSchema,
    failed_at: z.string(),
    last_backup: last_backup.nullable(),
  }),
  /** Too long without a run. `last_backup` is `null` when there has never been a backup. */
  z.object({ state: z.literal('overdue'), last_backup: last_backup.nullable() }),
]);

export type BackupStatus = z.infer<typeof backupStatusSchema>;
