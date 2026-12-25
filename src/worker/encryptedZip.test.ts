/** Issue #250 — an Import of the encrypted ZIP from HDC Data Exchange, over HTTP. All data is synthetic. */
import { apiErrorSchema } from '@shared/apiError';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answerTo, resetRecords } from './test/epiRecords';
import {
  child,
  children,
  everythingStored,
  importer,
  importFile,
  jsonFile,
  preflight,
  sendConfirmation,
  sendPreflight,
  storedChildren,
  workbookFile,
  zipFile,
} from './test/imports';
import { browser } from './test/signIn';

beforeEach(resetRecords);
afterEach(() => {
  vi.restoreAllMocks();
});

const WRONG_PASSWORD = /รหัสผ่าน ZIP ที่ตั้งไว้ในระบบ/;
const CORRUPT = /อ่านไฟล์ ZIP ไม่ได้/;
const UNEXPECTED = /ต้องมีไฟล์ \.xlsx, \.xls หรือ \.json เพียงไฟล์เดียว/;
const TOO_LARGE = /ใหญ่เกิน 10 MB/;

/** The bytes of a ZIP, changed by `edit`. */
async function edited(zip: File, edit: (bytes: Uint8Array<ArrayBuffer>, view: DataView) => void) {
  const bytes = new Uint8Array(await zip.arrayBuffer());
  edit(bytes, new DataView(bytes.buffer));
  return new File([bytes], zip.name);
}

/** Where the central directory describes the first entry. */
const directoryOf = (bytes: Uint8Array, view: DataView) => view.getUint32(bytes.length - 6, true);

/** Makes the ZIP say that its first entry unpacks to this size. */
const claiming = (zip: File, size: number) =>
  edited(zip, (bytes, view) => {
    view.setUint32(directoryOf(bytes, view) + 24, size, true);
  });

async function refusalOf(file: File) {
  const logged = (['log', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  const response = await sendPreflight(await importer(), file);
  const text = await response.text();
  const { code, message } = apiErrorSchema.parse(JSON.parse(text)).error;
  expect([response.status, code]).toEqual([400, 'INVALID_IMPORT_FILE']);
  for (const secret of [env.HDC_ZIP_PASSWORD, 'จำลอง', '0000000000001', 'inside'])
    expect(text).not.toContain(secret);
  for (const spy of logged) expect(spy).not.toHaveBeenCalled();
  return message;
}

describe('an encrypted ZIP', () => {
  it.each([
    ['AES', false],
    ['ZipCrypto', true],
  ])(
    'encrypted with %s has the Preflight and the Batch of the file in it',
    async (_, zipCrypto) => {
      await storedChildren(2);
      const inside = jsonFile(children(3), 'EPI-1YEAR.json');
      const zip = await zipFile([inside], { zipCrypto });
      const tab = await importer();

      const expected = await preflight(tab, inside);
      expect(await preflight(tab, zip)).toEqual({
        ...expected,
        fingerprint: expect.not.stringMatching(expected.fingerprint),
      });
      expect(await importFile(tab, zip)).toMatchObject({ inserted: 1, updated: 2 });
      expect((await answerTo(tab, '2569/1yr')).records).toHaveLength(3);
    },
  );

  it.each(['xlsx', 'biff8'] as const)('may hold a workbook (%s)', async (bookType) => {
    const tab = await importer();
    await importFile(tab, await zipFile([workbookFile([child({ hoscode: 588 })], bookType)]));
    expect((await answerTo(tab, '2569/1yr')).records[0]).toMatchObject({ hoscode: '00588' });
  });

  it('is refused at the confirmation when it is not the one that was preflighted', async () => {
    const tab = await importer();
    const { fingerprint, progress } = await preflight(tab, await zipFile([jsonFile([child()])]));
    const before = await everythingStored();

    const other = await zipFile([jsonFile(children(2))]);
    const response = await sendConfirmation(tab, other, { fingerprint, progress });

    expect(response.status).toBe(409);
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe('DIFFERENT_FILE');
    expect(await everythingStored()).toEqual(before);
  });

  it('never leaves the password in the database or an answer', async () => {
    const tab = await importer();
    const zip = await zipFile([jsonFile([child()])]);
    const answer = await preflight(tab, zip);
    const batch = await importFile(tab, zip);
    expect(JSON.stringify([answer, batch, await everythingStored()])).not.toContain(
      env.HDC_ZIP_PASSWORD,
    );
  });
});

describe('a ZIP that cannot be opened is refused without a word about its contents', () => {
  const inside = () => jsonFile(children(200), 'inside.json');

  it('when the password is another one', async () => {
    const zip = await zipFile([inside()], { password: 'another-synthetic-password' });
    expect(await refusalOf(zip)).toMatch(WRONG_PASSWORD);
  });

  it('when the password is another one and the encryption is ZipCrypto', async () => {
    // ZipCrypto checks one byte, so a wrong password passes for one ZIP in 256 and only the CRC notices
    const refusals: string[] = [];
    for (let i = 0; i < 4; i++) {
      const options = { password: 'another-synthetic-password', zipCrypto: true };
      refusals.push(await refusalOf(await zipFile([inside()], options)));
    }
    expect(refusals).toContainEqual(expect.stringMatching(WRONG_PASSWORD));
  });

  it('when the Worker holds no password', async () => {
    const tab = await importer();
    const unset = browser(undefined, { ...env, HDC_ZIP_PASSWORD: undefined as unknown as string });
    for (const [name, value] of tab.cookies) unset.cookies.set(name, value);
    const response = await sendPreflight(unset, await zipFile([inside()], { password: 'x' }));
    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(await response.json()).error.message).toMatch(WRONG_PASSWORD);
  });

  it.each([false, true])('when its data is damaged (ZipCrypto: %s)', async (zipCrypto) => {
    const zip = await edited(await zipFile([inside()], { zipCrypto }), (bytes, view) => {
      const middle = directoryOf(bytes, view) >> 1;
      bytes[middle]! ^= 0xff;
    });
    expect(await refusalOf(zip)).toMatch(CORRUPT);
  });

  it('when it was cut off, or is no ZIP at all', async () => {
    const zip = await zipFile([inside()]);
    expect(await refusalOf(new File([zip.slice(0, zip.size / 2)], 'EPI.zip'))).toMatch(CORRUPT);
    expect(await refusalOf(new File(['จำลอง'], 'EPI.zip'))).toMatch(CORRUPT);
    expect(await refusalOf(new File([], 'EPI.zip'))).toMatch(CORRUPT);
  });
});

describe('a ZIP with unexpected contents is refused', () => {
  it('when it holds no file, several files or a file of another kind', async () => {
    const file = jsonFile([child()], 'inside.json');
    expect(await refusalOf(await zipFile([]))).toMatch(UNEXPECTED);
    expect(await refusalOf(await zipFile([file, jsonFile([], 'inside-2.json')]))).toMatch(
      UNEXPECTED,
    );
    expect(await refusalOf(await zipFile([new File(['จำลอง'], 'inside.csv')]))).toMatch(UNEXPECTED);
    expect(await refusalOf(await zipFile([await zipFile([file])]))).toMatch(UNEXPECTED);
  });

  it('when it is not encrypted', async () => {
    const zip = await zipFile([jsonFile([child()], 'inside.json')], { password: null });
    expect(await refusalOf(zip)).toMatch(/ไม่ได้เข้ารหัส/);
  });

  it('when its name or the name of the file in it says another Age Group', async () => {
    const otherAge = /กลุ่มอายุที่เลือกไม่ตรงกับชื่อไฟล์/;
    const rows = [child()];
    expect(await refusalOf(await zipFile([jsonFile(rows, 'EPI-2YEAR.json')]))).toMatch(otherAge);
    expect(
      await refusalOf(await zipFile([jsonFile(rows, 'x.json')], { name: 'EPI-2YEAR.zip' })),
    ).toMatch(otherAge);
  });

  it('when the file in it breaks a rule for every file', async () => {
    expect(await refusalOf(await zipFile([jsonFile([child({ bcg_date: 'x' })])]))).toMatch(
      /วันที่ไม่ถูกต้อง: bcg_date/,
    );
  });
});

describe('a ZIP is bounded', () => {
  const zeros = (size: number) => new File([new Uint8Array(size)], 'inside.json');
  const MB = 1024 * 1024;

  it('refuses a small one that unpacks to more than 10 MB', async () => {
    const zip = await zipFile([zeros(10 * MB + 1)]);
    expect(zip.size).toBeLessThan(MB);
    expect(await refusalOf(zip)).toMatch(TOO_LARGE);
  });

  it('does not believe a size that the ZIP only claims', async () => {
    expect(await refusalOf(await claiming(await zipFile([zeros(11 * MB)]), 100))).toMatch(CORRUPT);
  });

  it('refuses one that is itself larger than 10 MB', async () => {
    const zip = new File([new Uint8Array(10 * MB + 1)], 'EPI.zip');
    const response = await sendPreflight(await importer(), zip);
    expect(response.status).toBe(413);
  });
});
