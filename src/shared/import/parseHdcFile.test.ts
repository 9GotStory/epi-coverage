import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { HdcFileError, parseHdcFile } from './parseHdcFile';
import { type EpiAge, hdcSourceFields } from '../vaccine/hdcSourceFields';

const base = {
  hoscode: '00588',
  cid: '0000000000001',
  name: 'ข้อมูล',
  lname: 'จำลอง',
  birth: '2025-01-01',
  bcg_date: '2025-01-01',
};
const json = (rows: unknown, name = 'EPI-1YEAR.json') =>
  new File([JSON.stringify(rows)], name, { type: 'application/json' });

describe('HDC parsing contract', () => {
  it('normalizes aliases and all facility codes, preserving text addresses', async () => {
    const { rows } = await parseHdcFile(
      json([
        {
          ...base,
          hoscode: 588,
          bcg_hospcode: 1,
          bcg_input_hosp: 'AE123',
          addr: '001/2',
          heck_typearea: 3,
        },
      ]),
      1,
    );
    expect(rows[0]).toMatchObject({
      hoscode: '00588',
      bcg_hospcode: '00001',
      bcg_input_hosp: 'AE123',
      addr: '001/2',
      check_typearea: '3',
    });
  });
  it('retains entirely empty Excel columns while omitted JSON keys remain absent', async () => {
    const sheet = utils.aoa_to_sheet([
      Object.keys(base).concat('bcg_input_hosp'),
      Object.values(base).concat(''),
    ]);
    const book = utils.book_new();
    utils.book_append_sheet(book, sheet, 'HDC');
    const file = new File([write(book, { type: 'array', bookType: 'xlsx' })], 'test.xlsx');
    const parsed = await parseHdcFile(file, 1);
    expect(parsed.columns).toContain('bcg_input_hosp');
    expect(parsed.rows[0]!.bcg_input_hosp).toBeNull();
    expect((await parseHdcFile(json([base]), 1)).rows[0]).not.toHaveProperty('bcg_input_hosp');
  });
  it('validates after row 50, rejects impossible dates, and rejects duplicate identities', async () => {
    const rows = Array.from({ length: 51 }, (_, index) => ({
      ...base,
      cid: String(index).padStart(13, '0'),
    }));
    rows[50]!.birth = '2025-02-30';
    await expect(parseHdcFile(json(rows), 1)).rejects.toThrow('วันที่');
    await expect(parseHdcFile(json([base, base]), 1)).rejects.toThrow('ซ้ำ');
  });
  it('rejects ambiguous headers, wrong age, unsupported data and protected metadata before upload', async () => {
    await expect(parseHdcFile(json([{ ...base, hosp: '00001' }]), 1)).rejects.toThrow('ซ้ำ');
    await expect(parseHdcFile(json([base], 'EPI-5YEAR.json'), 1)).rejects.toThrow('กลุ่มอายุ');
    await expect(parseHdcFile(json([{ ...base, is_active: 'TRUE' }]), 1)).rejects.toThrow(
      'ไม่รองรับ',
    );
    await expect(parseHdcFile(json({ data: [base] }), 1)).rejects.toThrow('JSON');
  });
  it.each<[EpiAge, string[]]>([
    [5, []],
    [3, ['dtp5', 'opv5', 'pcv4']],
    [2, ['dtp5', 'opv5', 'pcv4', 'je3', 'j12']],
    [1, ['dtp4', 'dtp5', 'opv4', 'opv5', 'mmr2', 'pcv4', 'je1', 'je2', 'je3', 'j11', 'j12']],
  ])('accepts these columns at %i years, in the order of an export', (age, withoutDoses) => {
    // Written out, so that a change of the contract is a decision (Issue #245)
    const dosesWithFacility = `bcg_date bcg_hospcode hbv1_date hbv2_date hbv3_date hbv4_date
      dtp1_date dtp2_date dtp3_date dtp4_date dtp4_hospcode dtp5_date dtp5_hospcode
      hib1_date hib2_date hib3_date ipv1_date ipv2_date
      opv1_date opv2_date opv3_date opv4_date opv4_hospcode opv5_date opv5_hospcode
      mmr1_date mmr2_date mmr2_hospcode rv21_date rv22_date rv31_date rv32_date rv33_date
      pcv1_date pcv2_date pcv3_date pcv4_date
      je1_date je2_date je3_date j11_date j11_hospcode j12_date j12_hospcode`;
    const dosesInOrder = `bcg hbv1 hbv2 hbv3 hbv4 dtp1 dtp2 dtp3 dtp4 dtp5 hib1 hib2 hib3
      ipv1 ipv2 opv1 opv2 opv3 opv4 opv5 mmr1 mmr2 rv21 rv22 rv31 rv32 rv33
      pcv1 pcv2 pcv3 pcv4 je1 je2 je3 j11 j12`;
    const words = (text: string) => text.trim().split(/\s+/);
    const facilityColumns = words(dosesInOrder)
      .flatMap((dose) => [`${dose}_hospcode`, `${dose}_input_hosp`])
      .filter((field) => !words(dosesWithFacility).includes(field));
    const expected = [
      ...words('hoscode hosname pid cid name lname sex birth check_vhid'),
      ...words(dosesWithFacility),
      ...words('result addr check_typearea nation discharge'),
      ...words('g_hbv g_dtp g_hib g_opv g_mmr g_rv g_pcv'),
      ...facilityColumns,
    ].filter((field) => !withoutDoses.includes(field.split('_')[0]!));

    expect(hdcSourceFields(age)).toEqual(expected);
  });
});

it('supports masked CIDs with unique PIDs and refuses masked records without PID', async () => {
  const rows = [
    { ...base, cid: '123456*******', pid: '001' },
    { ...base, cid: '123456*******', pid: '002' },
  ];
  expect((await parseHdcFile(json(rows), 1)).rows).toHaveLength(2);
  await expect(parseHdcFile(json([{ ...base, cid: '123456*******' }]), 1)).rejects.toThrow('PID');
});

it('allows same PID and CID with different sex, birth or village; rejects the full duplicate key', async () => {
  const row = { ...base, pid: '001', sex: '1', check_vhid: '00123' };
  const variants = [
    row,
    { ...row, sex: '2' },
    { ...row, birth: '2025-01-02' },
    { ...row, check_vhid: '00124' },
  ];
  expect((await parseHdcFile(json(variants), 1)).rows).toHaveLength(4);
  await expect(parseHdcFile(json([row, { ...row, sex: 1 }]), 1)).rejects.toThrow('ซ้ำ');
});

describe('Issue #247 — a file with the wrong structure is refused without showing what is in it', () => {
  const refusalOf = async (file: File) => {
    const refusal = await parseHdcFile(file, 1).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refusal).toBeInstanceOf(HdcFileError);
    return (refusal as HdcFileError).message;
  };
  const NAME = 'สมชาย';
  const CID = '1234567890123';

  it('JSON that is cut short', async () => {
    const message = await refusalOf(new File([`[{"name":"${NAME}","cid":"${CID}`], 'EPI.json'));
    expect(message).toContain('JSON');
    expect(message).not.toMatch(/สมชาย|1234/);
  });

  it('a sheet without a header row, whose first child stands where the column names belong', async () => {
    const book = utils.book_new();
    const sheet = utils.aoa_to_sheet([
      ['00588', CID, NAME, 'จำลอง', '2025-01-01'],
      ['00588', '0000000000002', 'ข้อมูล', 'จำลอง', '2025-01-01'],
    ]);
    utils.book_append_sheet(book, sheet, 'HDC');
    const message = await refusalOf(
      new File([write(book, { type: 'array', bookType: 'xlsx' })], 'EPI.xlsx'),
    );
    expect(message).toBe('ไม่พบคอลัมน์ที่จำเป็น: hoscode, cid, name, lname, birth');
  });

  it('a workbook that is no workbook', async () => {
    const zipHeader = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    expect(await refusalOf(new File([zipHeader], 'EPI.xlsx'))).toMatch(/Excel/);
  });

  it('a value that is no text, number or truth value', async () => {
    const message = await refusalOf(json([{ ...base, addr: '1', result: { note: NAME } }]));
    expect(message).toBe('แถว 2: ค่าไม่ถูกต้องใน result');
  });
});
