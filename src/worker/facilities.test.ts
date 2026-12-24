/** Issue #241 — the Facilities a User can be moved to, over HTTP. All data is synthetic. */
import { facilitiesAnswerSchema } from '@shared/facilities';
import { beforeEach, describe, expect, it } from 'vitest';
import { givenFacilities, resetAccounts } from './test/accounts';
import { browser, signedInAs } from './test/signIn';

beforeEach(resetAccounts);

describe('GET /api/facilities', () => {
  it('lists every Facility to any signed-in User, codes as text and whether it is in use', async () => {
    await givenFacilities();
    const tab = await signedInAs({ role: 'user' });

    const response = await tab.get('/api/facilities');

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      facilities: [
        { hoscode: '00588', hosname: 'สสอ. จำลอง', is_active: true },
        { hoscode: '06422', hosname: 'รพ.สต. จำลอง', is_active: true },
        { hoscode: '06499', hosname: 'รพ.สต. ปิดแล้ว', is_active: false },
      ],
    });
    expect(facilitiesAnswerSchema.safeParse(body).success).toBe(true);
  });

  it('answers 401 without a Session', async () => {
    expect((await browser().get('/api/facilities')).status).toBe(401);
  });
});
