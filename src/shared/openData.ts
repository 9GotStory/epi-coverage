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
