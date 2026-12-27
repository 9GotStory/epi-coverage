import type { BackupStatus } from '@shared/backupStatus';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { fetchBackupStatus } from '../../../shared/lib/api';
import { formatDateTimeStr } from '../../../shared/utils/dateUtils';

const SCHEDULE = 'ทุกวันอาทิตย์ เวลา 03:00 น.';
const ASK_FOR_HELP = 'โปรดแจ้งผู้ดูแลระบบให้ตรวจสอบ';

const useBackupStatus = () =>
  useQuery({ queryKey: ['backupStatus'], queryFn: fetchBackupStatus, staleTime: 0 });

/** What is wrong, or `null` when nothing is. */
function problemIn(status: BackupStatus): { title: string; text: string } | null {
  if (status.state === 'overdue') {
    return status.last_backup
      ? {
          title: 'ไม่มีการสำรองข้อมูลสำเร็จมาเกิน 8 วัน',
          text: `สำรองสำเร็จล่าสุด ${formatDateTimeStr(status.last_backup)} ${ASK_FOR_HELP}`,
        }
      : {
          title: 'ยังไม่เคยสำรองข้อมูลสำเร็จ',
          text: `ระบบควรสำรอง${SCHEDULE} ${ASK_FOR_HELP}`,
        };
  }
  if (status.state !== 'failed') return null;

  const failedAt = formatDateTimeStr(status.failed_at);
  if (status.step === 'delete_old_backups') {
    return {
      title: 'สำรองข้อมูลแล้ว แต่ลบไฟล์เก่าไม่สำเร็จ',
      text: `ไฟล์ของ ${failedAt} ใช้ได้ตามปกติ ${ASK_FOR_HELP}`,
    };
  }
  const step = { read_database: 'อ่านฐานข้อมูล', write_file: 'บันทึกไฟล์' }[status.step];
  const usable = status.last_backup
    ? `ไฟล์สำรองที่ใช้ได้ล่าสุดคือ ${formatDateTimeStr(status.last_backup)}`
    : 'ยังไม่มีไฟล์สำรองที่ใช้ได้';
  return {
    title: 'การสำรองข้อมูลรอบล่าสุดล้มเหลว',
    text: `เมื่อ ${failedAt} ขั้นตอน${step}ไม่สำเร็จ ${usable} ${ASK_FOR_HELP}`,
  };
}

/** Above the tabs of `/admin`, only while something is wrong (Issue #302). Only for a superadmin; the server checks. */
export function BackupWarning() {
  const { data } = useBackupStatus();
  const problem = data && problemIn(data);
  if (!problem) return null;
  return (
    <div
      role="alert"
      className="mb-6 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4"
    >
      <AlertCircle aria-hidden className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
      <div className="min-w-0">
        <p className="font-semibold text-amber-800">{problem.title}</p>
        <p className="mt-1 text-sm text-amber-700">{problem.text}</p>
      </div>
    </div>
  );
}

function describe(status: Exclude<BackupStatus, { state: 'none' }>): string {
  if (status.state === 'waiting') return 'ยังไม่มีการสำรองข้อมูล กำลังรอรอบแรก';
  if (!status.last_backup) return 'ยังไม่เคยสำรองข้อมูลสำเร็จ';
  return `สำรองสำเร็จล่าสุด ${formatDateTimeStr(status.last_backup)}`;
}

/** When the last backup was made. Nothing in an environment without backups. */
export function BackupCard() {
  const { data, isError } = useBackupStatus();
  if (data?.state === 'none') return null;
  return (
    <section
      aria-labelledby="backup-status"
      className="rounded-2xl border border-slate-200 bg-white p-4 text-sm"
    >
      <h3 id="backup-status" className="font-semibold text-slate-900">
        การสำรองข้อมูล
      </h3>
      <p className="mt-1 text-slate-600">
        {data
          ? `${describe(data)} ระบบสำรองอัตโนมัติ${SCHEDULE}`
          : isError
            ? 'อ่านสถานะการสำรองข้อมูลไม่ได้'
            : 'กำลังอ่านสถานะการสำรองข้อมูล...'}
      </p>
    </section>
  );
}
