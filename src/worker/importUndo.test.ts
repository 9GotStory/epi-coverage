/**
 * Issue #249 — Import Undo over HTTP: the behaviours of ADR-0009. All data is synthetic.
 *
 * Carries over the behaviour of backend/tests/hdc-import.test.cjs (Issues #139, #140). Its tests of an
 * Unfinished Import Undo have no counterpart: what they protected is that an undo is complete before it
 * counts and is recorded once, and that is asserted here. The Dashboard Summaries are in summaries.test.ts.
 */
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerTo, pidsSeenBy, resetRecords } from './test/epiRecords';
import {
  child,
  children,
  eventsOf,
  everythingStored,
  historyOf,
  importer,
  importFile,
  interrupted,
  sendUndo,
  storedChild,
  undoLatest,
  undoPreviewOf,
} from './test/imports';
import { browser, ORIGIN, signedInAs } from './test/signIn';
import { codeOf, eventsSeenBy } from './test/vaccineRules';

beforeEach(resetRecords);
afterEach(() => {
  vi.restoreAllMocks();
});

const SCOPE = '2569/1yr';
const sync = { mode: 'sync' } as const;
const stateOf = async () =>
  (
    await env.DB.prepare(
      'SELECT pid, is_active, deactivated_by_batch FROM epi_records ORDER BY id',
    ).all()
  ).results;

/**
 * The incident of 2026-11-11: six children, of whom one really moved out, and then a Full-File Sync of a
 * file with four other children.
 */
async function wrongFullFileSync() {
  const tab = await importer();
  await importFile(tab, children(6), sync);
  const movedOut = await importFile(tab, children(5), sync);
  const before = await stateOf();
  const wrong = await importFile(tab, children(4, {}, 101), sync);
  expect(wrong).toMatchObject({ inserted: 4, updated: 0, deactivated: 5 });
  return { tab, wrong, movedOut, before };
}

/** Refused with this code by the preview and by the request, and nothing is written. */
async function expectRefused(
  tab: Awaited<ReturnType<typeof importer>>,
  batchId: string,
  refusal: string,
) {
  const before = await everythingStored();
  expect(await undoPreviewOf(tab)).toMatchObject({
    eligible: false,
    refusal,
    batch: { batch_id: batchId },
  });
  const response = await sendUndo(tab, batchId);
  expect(await codeOf(response)).toBe(refusal);
  expect(response.status).toBe(409);
  expect(await everythingStored()).toEqual(before);
}

describe('the preview', () => {
  it('shows the latest Batch and what would change, per Facility too, and writes nothing', async () => {
    const tab = await importer();
    await importFile(tab, [...children(3), child({ hoscode: '06499', cid: '0000000000009' })]);
    const file = [...children(2, {}, 101), child({ hoscode: '06422', cid: '0000000000201' })];
    const batch = await importFile(tab, file, sync);
    const before = await everythingStored();

    expect(await undoPreviewOf(await importer())).toEqual({
      eligible: true,
      fiscal_year: 2569,
      age_group: '1yr',
      batch,
      would_deactivate: 3,
      would_reactivate: 3,
      active_after: 4,
      facilities: [
        { hoscode: '00588', would_deactivate: 2, would_reactivate: 3 },
        { hoscode: '06422', would_deactivate: 1, would_reactivate: 0 },
      ],
    });
    expect(await everythingStored()).toEqual(before);
  });

  it('says that there is no Batch, also when another Fiscal Year or Age Group has one', async () => {
    const tab = await importer();
    await importFile(tab, [child()], { path: '2570/1yr' });
    await importFile(tab, [child()], { path: '2569/2yr' });

    expect(await undoPreviewOf(tab)).toEqual({
      eligible: false,
      fiscal_year: 2569,
      age_group: '1yr',
      batch: null,
      refusal: 'NO_BATCH',
    });
  });

  it('says that no Active Record would be left', async () => {
    const tab = await importer();
    await importFile(tab, children(2));
    expect(await undoPreviewOf(tab)).toMatchObject({ would_deactivate: 2, active_after: 0 });
  });
});

describe('Import Undo', () => {
  it('of a wrong Full-File Sync restores the cohort, and those who moved out before stay out', async () => {
    const { tab, wrong, movedOut, before } = await wrongFullFileSync();

    const undone = await undoLatest(tab);

    expect(undone).toEqual({
      fiscal_year: 2569,
      age_group: '1yr',
      batch_id: wrong.batch_id,
      deactivated: 4,
      reactivated: 5,
      undone_at: expect.any(String),
    });
    expect(await pidsSeenBy(tab, SCOPE)).toEqual(['1', '2', '3', '4', '5']);
    expect(await stateOf()).toEqual([
      ...before,
      // Kept, and no Full-File Sync deactivated them
      ...[101, 102, 103, 104].map((pid) => ({
        pid: String(pid),
        is_active: 0,
        deactivated_by_batch: null,
      })),
    ]);
    expect(before.at(-1)).toEqual({
      pid: '6',
      is_active: 0,
      deactivated_by_batch: movedOut.batch_id,
    });
  });

  it('of a Batch in the default mode deactivates those it added, and nobody else', async () => {
    const tab = await importer();
    await importFile(tab, children(2));
    await importFile(tab, children(2), { path: '2570/1yr' });
    await importFile(tab, children(2), { path: '2569/2yr' });
    await importFile(tab, [...children(2, {}, 51), child({ hoscode: '06422', pid: '60' })]);

    expect(await undoLatest(tab)).toMatchObject({ deactivated: 3, reactivated: 0 });

    expect(await pidsSeenBy(tab, SCOPE)).toEqual(['1', '2']);
    expect(await pidsSeenBy(tab, '2570/1yr')).toEqual(['1', '2']);
    expect(await pidsSeenBy(tab, '2569/2yr')).toEqual(['1', '2']);
  });

  it('changes no value of a record, and neither the history nor the As-of Date', async () => {
    const tab = await importer();
    await importFile(tab, children(2, { addr: '12' }));
    const { records } = await answerTo(tab, SCOPE);
    const wrong = await importFile(tab, children(2, {}, 51), sync);
    const history = await historyOf(tab);

    await undoLatest(tab);

    expect(await answerTo(tab, SCOPE)).toEqual({ records, as_of: wrong.imported_at });
    expect(await historyOf(tab)).toEqual(history);
  });

  it('writes one Audit Log event, with counts and Facility Codes only', async () => {
    const { wrong } = await wrongFullFileSync();
    const other = await importer({ email: 'other@example.test' });

    const { undone_at } = await undoLatest(other);

    expect((await eventsSeenBy(other)).at(-1)).toEqual({
      email: 'other@example.test',
      action: 'undo_epi_import',
      details:
        `Batch ${wrong.batch_id}: undone (sync). 1yr FY 2569: 4 deactivated, 5 reactivated; ` +
        'facilities [00588]',
    });
    expect(await eventsOf('undo_epi_import')).toEqual([
      expect.objectContaining({ timestamp: undone_at, user_agent: 'Synthetic Browser/1.0' }),
    ]);
  });

  it('lets the correct file bring everyone back', async () => {
    const { tab } = await wrongFullFileSync();
    await undoLatest(tab);
    await importFile(tab, children(5), sync);
    expect(await pidsSeenBy(tab, SCOPE)).toEqual(['1', '2', '3', '4', '5']);
  });

  it('is not undone by the confirmation of its Import sent again', async () => {
    const tab = await importer();
    const batchId = crypto.randomUUID();
    const batch = await importFile(tab, [child()], { batchId });
    await undoLatest(tab);
    expect(await importFile(tab, [child()], { batchId })).toEqual(batch);
    expect(await pidsSeenBy(tab, SCOPE)).toEqual([]);
  });
});

describe('Import Undo is refused', () => {
  it('for a Batch that updated a stored record', async () => {
    const tab = await importer();
    await importFile(tab, children(2));
    const { batch_id } = await importFile(tab, children(3), sync);
    await expectRefused(tab, batch_id, 'UPDATED_EXISTING');
  });

  it('for a Batch that made a deactivated record active again', async () => {
    await storedChild({ is_active: 0, deactivated_by_batch: 'batch-2' });
    const tab = await importer();
    const { batch_id } = await importFile(tab, [child()]);
    await expectRefused(tab, batch_id, 'UPDATED_EXISTING');
  });

  it('a second time, and an undone Batch still blocks the one before it', async () => {
    const tab = await importer();
    const first = await importFile(tab, children(2));
    const second = await importFile(tab, children(2, {}, 51));
    await undoLatest(tab);

    await expectRefused(tab, second.batch_id, 'ALREADY_UNDONE');
    const response = await sendUndo(tab, first.batch_id);
    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe('NEWER_IMPORT');
    expect(await pidsSeenBy(tab, SCOPE)).toEqual(['1', '2']);
  });

  it.each(['00588', '06422'])(
    'for a Batch that is no longer the latest, whichever Facility the later one wrote to (%s)',
    async (hoscode) => {
      const tab = await importer();
      const { batch_id } = await importFile(tab, children(2));
      const later = await importFile(tab, children(1, { hoscode }, 51));
      const before = await everythingStored();

      expect((await undoPreviewOf(tab)).batch).toEqual(later);
      const response = await sendUndo(tab, batch_id);

      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe('NEWER_IMPORT');
      expect(await everythingStored()).toEqual(before);
    },
  );

  it.each([
    ['a record it added is not active', "is_active = 0 WHERE pid = '101'"],
    ['a record it added belongs to another Batch', "last_seen_batch = 'x' WHERE pid = '101'"],
    [
      'a record it deactivated is active',
      "is_active = 1, deactivated_by_batch = NULL WHERE pid = '1'",
    ],
    ['nobody recorded whom it deactivated', "deactivated_by_batch = NULL WHERE pid = '1'"],
  ])('when it cannot be exact: %s', async (_case, change) => {
    const { tab, wrong } = await wrongFullFileSync();
    await env.DB.prepare(`UPDATE epi_records SET ${change}`).run();
    await expectRefused(tab, wrong.batch_id, 'RECORDS_DIFFER');
  });

  it.each([
    ['that does not exist', SCOPE, () => crypto.randomUUID()],
    ['at the address of another Fiscal Year', '2570/1yr', (batchId: string) => batchId],
    ['at the address of another Age Group', '2569/2yr', (batchId: string) => batchId],
  ])('for a Batch %s', async (_case, path, idFor) => {
    const tab = await importer();
    const { batch_id } = await importFile(tab, [child()]);
    const before = await everythingStored();

    const response = await sendUndo(tab, idFor(batch_id), path);

    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe('NO_BATCH');
    expect(await everythingStored()).toEqual(before);
  });
});

describe('all or nothing', () => {
  afterEach(() => env.DB.prepare('DROP TRIGGER IF EXISTS forced_failure').run());

  it.each([
    ['the last record', 'UPDATE ON epi_records', "NEW.pid = '5'"],
    ['the Audit Log event', 'INSERT ON audit_logs', "NEW.action = 'undo_epi_import'"],
  ])('a failure while writing %s leaves no trace', async (_what, event, condition) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { tab, wrong } = await wrongFullFileSync();
    const before = await everythingStored();
    await env.DB.prepare(
      `CREATE TRIGGER forced_failure BEFORE ${event} WHEN ${condition}
       BEGIN SELECT RAISE(ABORT, 'forced failure'); END`,
    ).run();

    const response = await sendUndo(tab, wrong.batch_id);

    expect(response.status).toBe(500);
    expect(await everythingStored()).toEqual(before);
    const said = JSON.stringify(log.mock.calls.map((call) => call.map(String)));
    expect(said + (await response.text())).not.toMatch(/ข้อมูล|จำลอง|00000000/);

    // Nothing has to be finished by hand: the same undo works once the database does
    await env.DB.prepare('DROP TRIGGER forced_failure').run();
    expect(await undoLatest(tab)).toMatchObject({ deactivated: 4, reactivated: 5 });
  });

  it('of two at once exactly one succeeds', async () => {
    const { wrong } = await wrongFullFileSync();
    const rivals = [await importer(), await importer()];

    const answers = await Promise.all(rivals.map((tab) => sendUndo(tab, wrong.batch_id)));

    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(await codeOf(answers.find(({ status }) => status === 409)!)).toBe('ALREADY_UNDONE');
    expect(await eventsOf('undo_epi_import')).toHaveLength(1);
  });

  it.each([
    ['another Import', 'NEWER_IMPORT', (hoscode: string) => importFileAs(hoscode)],
    ['the same undo', 'ALREADY_UNDONE', async () => undoLatest(await importer())],
  ])(
    'is refused by the write transaction when %s commits just before it',
    async (_what, code, meanwhile) => {
      const { tab, wrong } = await wrongFullFileSync();
      let before: unknown;
      const { slow, happened } = interrupted(
        tab,
        async () => {
          await meanwhile('06422');
          before = await everythingStored();
        },
        1,
      );

      const response = await sendUndo(slow, wrong.batch_id);

      expect(happened()).toBe(true);
      expect(response.status).toBe(409);
      expect(await codeOf(response)).toBe(code);
      expect(await everythingStored()).toEqual(before);
    },
  );

  async function importFileAs(hoscode: string) {
    return importFile(await importer(), [child({ hoscode, pid: '900' })]);
  }
});

describe('who may undo an Import', () => {
  it('an administrator, but no visitor and no other User, also of the District Office', async () => {
    const { batch_id } = await importFile(await importer({ role: 'superadmin' }), [child()]);
    const before = await everythingStored();
    for (const [tab, status] of [
      [browser(), 401],
      [await signedInAs({ hoscode: '00588' }), 403],
    ] as const) {
      expect((await tab.get(`/api/imports/${SCOPE}/undo`)).status).toBe(status);
      expect((await sendUndo(tab, batch_id)).status).toBe(status);
    }
    expect(await everythingStored()).toEqual(before);
    const superadmin = await importer({ role: 'superadmin' });
    expect(await undoLatest(superadmin)).toMatchObject({ deactivated: 1 });
  });

  it('not a page of another site', async () => {
    const tab = await importer();
    const { batch_id } = await importFile(tab, [child()]);
    const path = `/api/imports/${SCOPE}/${batch_id}/undo`;
    const response = await tab.post(path, undefined, `${ORIGIN}.elsewhere.test`);
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe('WRONG_ORIGIN');
    expect(await pidsSeenBy(tab, SCOPE)).toEqual(['1']);
  });

  it.each(['2027/1yr', '2569/4yr'])('%s is no address', async (path) => {
    const tab = await importer();
    for (const response of [
      await tab.get(`/api/imports/${path}/undo`),
      await sendUndo(tab, crypto.randomUUID(), path),
    ]) {
      expect(response.status).toBe(400);
      expect(await codeOf(response)).toBe('INVALID_IMPORT_REQUEST');
    }
  });
});

it('no answer and no event holds a name, a CID or a birth date of a child', async () => {
  const tab = await importer();
  const secret = { name: 'ลับมาก', cid: '1234567890123', birth: '2025-02-03' };
  const { batch_id } = await importFile(tab, [child(secret)]);
  const texts = [
    await (await tab.get(`/api/imports/${SCOPE}/undo`)).text(),
    await (await sendUndo(tab, batch_id)).text(),
    JSON.stringify(await eventsSeenBy(tab)),
  ];
  expect(texts.join('\n')).not.toMatch(/ลับมาก|1234567890123|2025-02-03/);
});
