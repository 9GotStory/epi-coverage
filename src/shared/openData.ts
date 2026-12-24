import { z } from './zod';

/** The HDC OpenData (`CONTEXT.md` §15) datasets this system keeps, as MOPH names them. */
export const openDataTableSchema = z.enum([
  's_epi1',
  's_epi2',
  's_epi3',
  's_epi5',
  's_epi_complete',
]);

export type OpenDataTable = z.infer<typeof openDataTableSchema>;

/**
 * `GET /api/opendata/:fiscalYear/:table`: the upstream records of the district, as MOPH sent them. They are
 * aggregates, never Individual EPI Records (ADR-0002). Whoever uses them checks what is inside.
 */
export const openDataAnswerSchema = z.object({
  records: z.array(z.record(z.string(), z.unknown())),
});

export type OpenDataAnswer = z.infer<typeof openDataAnswerSchema>;

/**
 * How a sync went (docs/spec.md §3.1). `commit_failure`: everything was fetched or tried, but nothing was
 * written. Counts are of datasets, except `fresh`, which counts records.
 */
export const openDataSyncOutcomeSchema = z.object({
  status: z.enum(['success', 'partial_success', 'upstream_failure', 'commit_failure']),
  success: z.number(),
  failed: z.number(),
  fresh: z.number(),
  /** Whether the daily schedule or a superadmin started it. */
  source: z.enum(['trigger', 'manual']),
});

export type OpenDataSyncOutcome = z.infer<typeof openDataSyncOutcomeSchema>;

/** `GET /api/opendata/sync`, for a superadmin. */
export const openDataSyncAnswerSchema = z.object({
  running: z.boolean(),
  /** The latest sync that is over, or `null` when there is none. */
  last: openDataSyncOutcomeSchema
    .extend({ sync_id: z.string(), finished_at: z.string() })
    .nullable(),
  /** When a superadmin last started a sync, if it is no longer running and no sync has been over since. */
  unfinished_start: z.string().nullable(),
});

export type OpenDataSyncAnswer = z.infer<typeof openDataSyncAnswerSchema>;

/** `POST /api/opendata/sync`: the sync has been started and is not over yet. */
export const openDataSyncStartedSchema = z.object({ sync_id: z.string() });

export type OpenDataSyncStarted = z.infer<typeof openDataSyncStartedSchema>;
