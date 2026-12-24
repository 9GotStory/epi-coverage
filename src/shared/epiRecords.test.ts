/** Issue #245 — a stored Individual EPI Record as the rule engine and the views read it. All data is synthetic. */
import { describe, expect, it } from 'vitest';
import { toEpiRecord, type StoredEpiRecord } from './epiRecords';
import { hasSourceColumn } from './vaccine/sourceColumns';

const stored: StoredEpiRecord = {
  hoscode: '06422',
  pid: '0001',
  cid: '000000*******',
  sex: '1',
  birth: '2025-11-20',
  check_vhid: '00420601',
  fields: { hosname: 'รพ.สต. จำลอง', bcg_date: '2025-11-20', bcg_hospcode: '00588', mmr1_date: '' },
};

describe('toEpiRecord', () => {
  it('puts the identity and the source columns side by side, unchanged', () => {
    expect(toEpiRecord(stored, '1yr')).toMatchObject({
      hoscode: '06422',
      pid: '0001',
      cid: '000000*******',
      sex: '1',
      birth: '2025-11-20',
      check_vhid: '00420601',
      hosname: 'รพ.สต. จำลอง',
      bcg_date: '2025-11-20',
      bcg_hospcode: '00588',
    });
  });

  it('tells an empty column from one that no source file had', () => {
    const record = toEpiRecord(stored, '1yr');
    expect(record).toMatchObject({ mmr1_date: '', dtp1_date: '' });
    expect(hasSourceColumn(record, 'birth')).toBe(true);
    expect(hasSourceColumn(record, 'bcg_date')).toBe(true);
    expect(hasSourceColumn(record, 'mmr1_date')).toBe(true);
    expect(hasSourceColumn(record, 'dtp1_date')).toBe(false);
  });

  it('has every column of the Age Group, so that an export keeps its columns', () => {
    const oneYear = Object.keys(toEpiRecord(stored, '1yr'));
    expect(oneYear.indexOf('bcg_hospcode')).toBe(oneYear.indexOf('bcg_date') + 1);
    expect(oneYear).toContain('pcv3_input_hosp');
    expect(oneYear).not.toContain('mmr2_date');
    expect(Object.keys(toEpiRecord({ ...stored, fields: {} }, '5yr'))).toEqual(
      expect.arrayContaining(['mmr2_date', 'dtp5_date', 'j12_input_hosp', 'g_pcv']),
    );
  });
});
