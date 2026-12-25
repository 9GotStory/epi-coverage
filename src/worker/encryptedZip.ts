import { HdcFileError } from '@shared/import/parseHdcFile';
import {
  BlobReader,
  BlobWriter,
  ERR_ENCRYPTED,
  ERR_INVALID_PASSWORD,
  ZipReader,
} from '@zip.js/zip.js/lib/zip-core-native.js';

/** As much as an upload that is not packed may have (imports.ts), which also bounds the ZIP itself. */
const MAX_UNPACKED_BYTES = 10 * 1024 * 1024;

/** Without a password, zip.js says that the entry is encrypted. A stream may wrap the error in another one. */
const isAboutPassword = (error: unknown): boolean =>
  error instanceof Error &&
  (error.message === ERR_INVALID_PASSWORD ||
    error.message === ERR_ENCRYPTED ||
    isAboutPassword(error.cause));

const unexpectedContents = () =>
  new HdcFileError('ไฟล์ ZIP ต้องมีไฟล์ .xlsx, .xls หรือ .json เพียงไฟล์เดียว');

/**
 * The one file in an encrypted ZIP from HDC Data Exchange (Issue #250). Refuses with an `HdcFileError`, which
 * says nothing about the contents, not even the name of the file.
 */
export async function openEncryptedZip(zip: File, password: string): Promise<File> {
  // The CRC is what notices a wrong password that ZipCrypto lets through, one in 256
  const reader = new ZipReader(new BlobReader(zip), { useWebWorkers: false, checkCrc32: true });
  try {
    // Reads two entries at most, however many the ZIP lists
    const entries = reader.getEntriesGenerator();
    const first = await entries.next();
    if (first.done) throw unexpectedContents();
    const entry = first.value;
    if (entry.directory || !/\.(xlsx|xls|json)$/i.test(entry.filename)) throw unexpectedContents();
    if (!(await entries.next()).done) throw unexpectedContents();
    if (!entry.encrypted)
      throw new HdcFileError(
        'ไฟล์ ZIP นี้ไม่ได้เข้ารหัส ใช้ไฟล์ ZIP ตามที่ได้จาก HDC Data Exchange หรืออัปโหลดไฟล์ข้างในโดยตรง',
      );
    if (entry.uncompressedSize > MAX_UNPACKED_BYTES)
      throw new HdcFileError('ไฟล์ข้างใน ZIP ใหญ่เกิน 10 MB');
    // zip.js stops as soon as there is more than `uncompressedSize`
    const content = await entry.getData(new BlobWriter(), { password });
    return new File([content], entry.filename);
  } catch (error) {
    if (error instanceof HdcFileError) throw error;
    if (isAboutPassword(error))
      throw new HdcFileError(
        'รหัสผ่าน ZIP ที่ตั้งไว้ในระบบเปิดไฟล์นี้ไม่ได้ โปรดแจ้งผู้ดูแลระบบ หรือแตกไฟล์เองแล้วอัปโหลดไฟล์ข้างใน',
      );
    throw new HdcFileError('อ่านไฟล์ ZIP ไม่ได้ ไฟล์อาจไม่สมบูรณ์ โปรดดาวน์โหลดจาก HDC Data Exchange อีกครั้ง');
  }
}
