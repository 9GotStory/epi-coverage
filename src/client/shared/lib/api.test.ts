// @vitest-environment jsdom
/**
 * The one module that talks to a backend. Issue #239: the Worker's API answers with real HTTP statuses.
 * A 401 is a Session End (CONTEXT.md §51); no answer is a Lost Response (§50) and never a Session End.
 * Until its last caller is ported, `fetchApi` still reaches the GAS backend, whose answers say nothing
 * about the User's Session.
 *
 * Seam: the exported functions with the global `fetch` stubbed, listening for `auth:unauthorized` on
 * `window`. All payloads are synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safePreflight, syncPreflight, writtenBatch } from '../test/importAnswers';
import {
  changeUser,
  confirmImport,
  fetchApi,
  fetchAuditLog,
  fetchCoverageGoals,
  fetchDashboardSummaries,
  fetchDashboardSummaryYears,
  fetchEpiRecords,
  fetchFacilities,
  fetchFiscalYears,
  fetchRegistration,
  fetchSession,
  fetchUsers,
  LostResponseError,
  preflightImport,
  regenerateSummaries,
  register,
  saveFacility,
  ServerAnswerError,
  signOut,
  switchFacility,
} from './api';

vi.hoisted(() => vi.stubEnv('VITE_GAS_API_URL', 'https://example.test/exec'));

const LOST_RESPONSE_MESSAGE = 'ไม่ได้รับคำตอบจากเซิร์ฟเวอร์ — คำขออาจทำงานสำเร็จแล้ว โปรดตรวจสอบก่อนทำซ้ำ';

let sessionEnds = 0;
const onUnauthorized = () => {
  sessionEnds += 1;
};

function answerWith(answer: Response | Error) {
  const fetchStub = vi.fn<typeof fetch>(async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  });
  vi.stubGlobal('fetch', fetchStub);
  return fetchStub;
}

const failureOf = (request: Promise<unknown>) => request.then(() => null).catch((err) => err);

beforeEach(() => {
  sessionEnds = 0;
  window.addEventListener('auth:unauthorized', onUnauthorized);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  window.removeEventListener('auth:unauthorized', onUnauthorized);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Issue #239 — the Worker API', () => {
  const user = {
    id: 'U-1',
    email: 'staff@example.test',
    name: 'Synthetic User',
    hoscode: '00001',
    role: 'user',
  };

  it('reads the signed-in User', async () => {
    answerWith(Response.json({ user }));
    await expect(fetchSession()).resolves.toEqual(user);
  });

  it('reads that nobody is signed in', async () => {
    answerWith(Response.json({ user: null }));
    await expect(fetchSession()).resolves.toBeNull();
    expect(sessionEnds).toBe(0);
  });

  it('signs out with a request that changes state', async () => {
    const fetchStub = answerWith(new Response(null, { status: 204 }));
    await signOut();
    expect(fetchStub).toHaveBeenCalledWith(
      '/api/session',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });

  it('reads the Facilities a new person can register into', async () => {
    const registration = { facilities: [{ hoscode: '06422', hosname: 'รพ.สต. จำลอง' }] };
    answerWith(Response.json({ registration }));
    await expect(fetchRegistration()).resolves.toEqual(registration);
  });

  it('a Facility Code that is a number is not the answer of the Worker', async () => {
    const facilities = [{ hoscode: 6422, hosname: 'รพ.สต. จำลอง' }];
    answerWith(Response.json({ registration: { facilities } }));
    expect(await failureOf(fetchRegistration())).toBeInstanceOf(LostResponseError);
  });

  it('registers with the Facility Code as text', async () => {
    const fetchStub = answerWith(new Response(null, { status: 204 }));
    await register('06422');
    expect(fetchStub).toHaveBeenCalledWith('/api/registration', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"hoscode":"06422"}',
    });
  });

  it('reads the Users, with stored values that are no Role or Approval Status', async () => {
    const users = [
      {
        id: 'U-1',
        email: 'staff@example.test',
        name: 'Synthetic User',
        hoscode: '06422',
        role: 'Admin',
        status: '',
      },
    ];
    answerWith(Response.json({ users }));
    await expect(fetchUsers()).resolves.toEqual(users);
  });

  it('changes a User, sending only what changes', async () => {
    const fetchStub = answerWith(new Response(null, { status: 204 }));
    await changeUser('U-1/2', { hoscode: '06422' });
    expect(fetchStub).toHaveBeenCalledWith('/api/users/U-1%2F2', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '{"hoscode":"06422"}',
    });
  });

  it('reads the Facilities and the Audit Log', async () => {
    const facilities = [{ hoscode: '06422', hosname: 'รพ.สต. จำลอง', is_active: false }];
    answerWith(Response.json({ facilities }));
    await expect(fetchFacilities()).resolves.toEqual(facilities);

    const events = [
      {
        log_id: 'L-1',
        email: 'admin@example.test',
        action: 'synthetic_action',
        details: 'Synthetic details',
        timestamp: '2026-01-01T00:00:00.000Z',
      },
    ];
    answerWith(Response.json({ events }));
    await expect(fetchAuditLog()).resolves.toEqual(events);
  });

  it('saves a Facility under its code and switches it off', async () => {
    const fetchStub = answerWith(new Response(null, { status: 204 }));
    await saveFacility('00588', 'สสอ. จำลอง');
    expect(fetchStub).toHaveBeenLastCalledWith('/api/facilities/00588', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{"hosname":"สสอ. จำลอง"}',
    });
    await switchFacility('00588', false);
    expect(fetchStub).toHaveBeenLastCalledWith('/api/facilities/00588', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: '{"is_active":false}',
    });
  });

  it('reads the records of a Fiscal Year and Age Group for a Facility, with the As-of Date', async () => {
    const record = {
      hoscode: '06422',
      pid: '0001',
      cid: '000000*******',
      sex: '1',
      birth: '2025-11-20',
      check_vhid: '00420601',
      fields: { bcg_date: '2025-11-20' },
    };
    const answer = { records: [record], as_of: '2026-10-03T02:00:00.000Z' };
    const fetchStub = answerWith(Response.json(answer));
    const { records, asOfDate } = await fetchEpiRecords(2570, '1yr', '06422');
    expect(fetchStub).toHaveBeenLastCalledWith('/api/epi-records/2570/1yr?hoscode=06422', {
      method: 'GET',
    });
    expect(asOfDate).toBe('2026-10-03T02:00:00.000Z');
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ pid: '0001', birth: '2025-11-20', bcg_date: '2025-11-20' });
  });

  it('a record whose identifier is a number is not the answer of the Worker', async () => {
    const record = { hoscode: 6422, pid: '1', cid: '', sex: '1', birth: '2025-11-20' };
    const answer = { records: [{ ...record, check_vhid: '', fields: {} }], as_of: null };
    answerWith(Response.json(answer));
    expect(await failureOf(fetchEpiRecords(2570, '1yr', '06422'))).toBeInstanceOf(
      LostResponseError,
    );
  });

  it('reads the Fiscal Years', async () => {
    answerWith(Response.json({ fiscal_years: [2570, 2569] }));
    await expect(fetchFiscalYears()).resolves.toEqual([2570, 2569]);
  });

  it('reads the Coverage Goals', async () => {
    const goals = [
      { fiscal_year: 2569, quarter: 4, view: 2, vaccine_group: null, percent: 92.5 },
      { fiscal_year: null, quarter: 4, view: null, vaccine_group: 'mmr', percent: 0 },
    ];
    answerWith(Response.json({ goals }));
    await expect(fetchCoverageGoals()).resolves.toEqual(goals);
  });

  it('Issue #80: a Coverage Goal that is no number is not the answer of the Worker', async () => {
    const goal = { fiscal_year: null, quarter: 4, view: null, vaccine_group: null };
    answerWith(Response.json({ goals: [{ ...goal, percent: 'ร้อยละ 95' }] }));
    expect(await failureOf(fetchCoverageGoals())).toBeInstanceOf(LostResponseError);
  });

  it('reads the Dashboard Summaries of several Fiscal Years, under the table names of the pages', async () => {
    const summary = {
      total: 3,
      view2Coverage: 66.67,
      view2Passed: 2,
      facilityBreakdownV2: [
        { hoscode: '07002', hosname: 'รพ.สต. จำลอง', total: 3, passed: 2, coverage: 66.67 },
      ],
    };
    const computed_at = '2026-11-01T00:00:00.000Z';
    const fetchStub = answerWith(
      Response.json({
        summaries: [{ age_group: '5yr', fiscal_year: 2569, computed_at, summary }],
      }),
    );
    await expect(fetchDashboardSummaries([2568, 2569])).resolves.toEqual([
      {
        targetTable: 'Epi_5_Year',
        fiscalYear: 2569,
        summaryData: summary,
        updated_at: computed_at,
      },
    ]);
    expect(fetchStub.mock.calls[0]![0]).toBe(
      '/api/dashboard-summaries?fiscal_years=2568,2569&period=all',
    );
  });

  it('reads the Dashboard Summaries of one quarter', async () => {
    const fetchStub = answerWith(Response.json({ summaries: [] }));
    await expect(fetchDashboardSummaries([2569], 2)).resolves.toEqual([]);
    expect(fetchStub.mock.calls[0]![0]).toBe('/api/dashboard-summaries?fiscal_years=2569&period=2');
  });

  it('a summary whose Facility Code is a number is not the answer of the Worker', async () => {
    const facility = { hoscode: 7002, hosname: 'x', total: 3, passed: 2, coverage: 66.67 };
    const summary = {
      total: 3,
      view2Coverage: 66.67,
      view2Passed: 2,
      facilityBreakdownV2: [facility],
    };
    const row = { age_group: '1yr', fiscal_year: 2569, computed_at: '2026-11-01', summary };
    answerWith(Response.json({ summaries: [row] }));
    expect(await failureOf(fetchDashboardSummaries([2569]))).toBeInstanceOf(LostResponseError);
  });

  it('reads the Fiscal Years with summaries, under the table names of the pages', async () => {
    answerWith(
      Response.json({ years: { '1yr': [2568, 2569], '2yr': [2569], '3yr': [], '5yr': [2567] } }),
    );
    await expect(fetchDashboardSummaryYears()).resolves.toEqual({
      Epi_1_Year: [2568, 2569],
      Epi_2_Year: [2569],
      Epi_3_Year: [],
      Epi_5_Year: [2567],
    });
  });

  it('a 401 is a Session End, and an answer from the server', async () => {
    answerWith(Response.json({ error: { code: 'SESSION_ENDED', message: 'x' } }, { status: 401 }));
    expect(await failureOf(fetchSession())).toBeInstanceOf(ServerAnswerError);
    expect(sessionEnds).toBe(1);
  });

  it.each([403, 405, 500, 503])(
    'a %i is an answer from the server and no Session End',
    async (status) => {
      answerWith(
        Response.json({ error: { code: 'SYNTHETIC', message: 'Synthetic refusal' } }, { status }),
      );
      const error = await failureOf(fetchSession());
      expect(error).toBeInstanceOf(ServerAnswerError);
      expect(error.message).toBe('Synthetic refusal');
      expect(sessionEnds).toBe(0);
    },
  );

  it.each<[string, Response | Error]>([
    ['the network fails', new TypeError('Failed to fetch')],
    ['something other than the Worker answers', new Response('<html>502</html>', { status: 502 })],
    ['the answer is cut short', new Response('{"user":', { status: 200 })],
    ['a 401 is not the one of the Worker', Response.json({ message: 'proxy' }, { status: 401 })],
    ['a 200 is not the answer of the Worker', Response.json({ hello: 'portal' })],
  ])('it is a Lost Response and never a Session End when %s', async (_what, answer) => {
    answerWith(answer);
    const error = await failureOf(fetchSession());
    expect(error).toBeInstanceOf(LostResponseError);
    expect(error.message).toBe(LOST_RESPONSE_MESSAGE);
    expect(sessionEnds).toBe(0);
  });
});

it('Issue #252 — Summary Regeneration names only the Fiscal Year and sends no numbers', async () => {
  const answer = {
    fiscal_year: 2569,
    age_groups: ['1yr'],
    computed_at: '2025-12-09T18:30:00.000Z',
  };
  const fetchStub = answerWith(Response.json(answer));
  await expect(regenerateSummaries(2569)).resolves.toEqual(answer);
  expect(fetchStub.mock.calls).toEqual([
    ['/api/dashboard-summaries/2569/regenerate', { method: 'POST' }],
  ]);
});

describe('Issue #247 — Import', () => {
  const file = new File(['synthetic'], 'EPI.xlsx');
  const sentForm = (fetchStub: ReturnType<typeof answerWith>) => {
    const init = fetchStub.mock.calls[0][1]!;
    // The browser writes the Content-Type, which has to name the boundary of the form
    expect(init.headers).toBeUndefined();
    return init.body as FormData;
  };

  it('sends the whole file to the Preflight', async () => {
    const fetchStub = answerWith(Response.json(safePreflight));
    await expect(preflightImport(2569, '1yr', 'sync', file)).resolves.toEqual(safePreflight);
    expect(fetchStub).toHaveBeenCalledWith(
      '/api/imports/2569/1yr/preflight',
      expect.objectContaining({ method: 'POST' }),
    );
    const form = sentForm(fetchStub);
    expect((form.get('file') as File).name).toBe('EPI.xlsx');
    expect(form.get('mode')).toBe('sync');
  });

  it('confirms with the file, what its Preflight answered and the typed numbers under a reference', async () => {
    const fetchStub = answerWith(Response.json(writtenBatch));
    const confirmation = { file, preflight: syncPreflight, typed: { existing_children: '3' } };
    await expect(confirmImport(2569, '1yr', 'ref-1', confirmation)).resolves.toEqual(writtenBatch);
    expect(fetchStub).toHaveBeenCalledWith(
      '/api/imports/2569/1yr/ref-1',
      expect.objectContaining({ method: 'PUT' }),
    );
    const form = sentForm(fetchStub);
    const { file: sent, ...fields } = Object.fromEntries(form);
    expect((sent as File).name).toBe('EPI.xlsx');
    expect(fields).toEqual({
      mode: 'sync',
      fingerprint: 'synthetic-fingerprint',
      progress: '4',
      existing_children: '3',
    });
  });

  it('a refusal carries its code', async () => {
    const error = { code: 'STALE_PREFLIGHT', message: 'x' };
    answerWith(Response.json({ error }, { status: 409 }));
    const refusal = await failureOf(preflightImport(2569, '1yr', 'merge', file));
    expect(refusal).toBeInstanceOf(ServerAnswerError);
    expect(refusal.code).toBe('STALE_PREFLIGHT');
  });
});

describe('fetchApi, the GAS backend until it is ported', () => {
  it('a 200 resolves with the data', async () => {
    answerWith(Response.json({ status: 200, data: { success: true } }));
    await expect(fetchApi('getOpenData', {})).resolves.toEqual({
      status: 200,
      data: { success: true },
    });
  });

  it.each([401, 405, 500])(
    "Issue #217: an error status %i is the server's answer; it never ends the Session (Issue #239)",
    async (status) => {
      answerWith(Response.json({ status, data: { error: 'Synthetic refusal' } }));
      const error = await failureOf(fetchApi('getOpenData', {}));
      expect(error).toBeInstanceOf(ServerAnswerError);
      expect(error.message).toBe('Synthetic refusal');
      expect(sessionEnds).toBe(0);
    },
  );

  it('Issue #217: a request whose answer never arrived is a Lost Response', async () => {
    answerWith(new TypeError('Failed to fetch'));
    const error = await failureOf(fetchApi('getOpenData', {}));
    expect(error).toBeInstanceOf(LostResponseError);
    expect(sessionEnds).toBe(0);
  });
});
