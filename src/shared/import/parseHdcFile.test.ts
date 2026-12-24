/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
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
    await expect(parseHdcFile(json([{ ...base, ai_analysis: 'bad' }]), 1)).rejects.toThrow(
      'ไม่รองรับ',
    );
    await expect(parseHdcFile(json({ data: [base] }), 1)).rejects.toThrow('JSON');
  });
  it('keeps frontend source allowlists exactly aligned with backend schemas', () => {
    const context: { getEpiSchemas?: () => Record<string, string[]> } = {};
    runInNewContext(
      readFileSync(`${import.meta.dirname}/../../../backend/src/Setup.js`, 'utf8'),
      context,
    );
    const system = [
      'batch_id',
      'fiscal_year',
      'last_seen_batch',
      'is_active',
      'ai_analysis',
      'ai_analyzed_at',
      'source_columns',
      'deactivated_by_batch',
    ];
    for (const age of [1, 2, 3, 5] as EpiAge[]) {
      // In the same order too: it is the order of the columns in an export (Issue #245)
      expect(hdcSourceFields(age)).toEqual(
        [...context.getEpiSchemas!()[`Epi_${age}_Year`]!].filter(
          (field) => !system.includes(field),
        ),
      );
    }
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
