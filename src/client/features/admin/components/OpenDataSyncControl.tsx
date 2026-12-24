import { useEffect, useRef } from 'react';
import type { OpenDataSyncAnswer } from '@shared/openData';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { Button } from '../../../shared/components/ui/button';
import {
  fetchOpenDataSync,
  LOST_RESPONSE_MESSAGE,
  ServerAnswerError,
  startOpenDataSync,
} from '../../../shared/lib/api';
import { formatDateTimeStr } from '../../../shared/utils/dateUtils';

const SYNC_KEY = ['openDataSync'];
/** How often the state is read while a sync is running. */
const POLL_MS = 3000;

/** The state of the sync in one or two sentences. */
function describe({ running, last, unfinished_start }: OpenDataSyncAnswer): string {
  if (running) {
    return 'กำลังซิงค์ข้อมูลจากกระทรวงสาธารณสุข อาจใช้เวลาหลายนาที ออกจากหน้านี้ได้ ระบบจะทำงานต่อจนจบ';
  }
  if (unfinished_start) {
    return `การซิงค์ที่สั่งเมื่อ ${formatDateTimeStr(unfinished_start)} ไม่จบ ระบบยังใช้ข้อมูลเดิม`;
  }
  if (!last) return 'ยังไม่มีผลการซิงค์';

  const { status, success, failed, source, finished_at } = last;
  const outcome = {
    success: `สำเร็จครบ ${success} ชุดข้อมูล`,
    partial_success: `สำเร็จ ${success} จาก ${success + failed} ชุดข้อมูล ชุดที่ดึงไม่ได้ยังใช้ข้อมูลเดิม`,
    upstream_failure: 'ดึงข้อมูลไม่ได้ทุกชุด ระบบยังใช้ข้อมูลเดิม',
    commit_failure: 'บันทึกไม่สำเร็จ ระบบยังใช้ข้อมูลเดิม',
  }[status];
  const startedBy = source === 'manual' ? 'สั่งเอง' : 'อัตโนมัติ';
  return `ซิงค์ล่าสุด ${formatDateTimeStr(finished_at)} (${startedBy}): ${outcome}`;
}

const REFUSAL_TEXT: Record<string, string> = {
  OPENDATA_SYNC_RUNNING: 'มีการซิงค์กำลังทำงานอยู่แล้ว',
  OPENDATA_SYNC_TOO_SOON: 'เพิ่งมีการสั่งซิงค์ไปไม่ถึง 5 นาที โปรดรอแล้วลองใหม่',
  SESSION_ENDED: 'เซสชันสิ้นสุดแล้ว โปรดเข้าสู่ระบบใหม่',
  FORBIDDEN: 'บัญชีนี้ไม่มีสิทธิ์สั่งซิงค์',
};

function refusalText(error: Error) {
  if (!(error instanceof ServerAnswerError)) return LOST_RESPONSE_MESSAGE;
  return REFUSAL_TEXT[error.code ?? ''] ?? 'เซิร์ฟเวอร์ขัดข้อง การซิงค์อาจไม่ได้เริ่ม โปรดดูสถานะก่อนลองใหม่';
}

/** "Sync OpenData now" and how the latest sync went (Issue #254). Only for a superadmin; the server checks. */
export function OpenDataSyncControl({ onFinished }: { onFinished: () => void }) {
  const queryClient = useQueryClient();
  const sync = useQuery({
    queryKey: SYNC_KEY,
    queryFn: fetchOpenDataSync,
    staleTime: 0,
    refetchInterval: ({ state }) => (state.data?.running ? POLL_MS : false),
  });
  const start = useMutation({
    mutationFn: startOpenDataSync,
    // After a failure too: only the state says whether a Lost Response started the sync
    onSettled: () => queryClient.invalidateQueries({ queryKey: SYNC_KEY }),
  });

  const { reset } = start;
  const running = sync.data?.running;
  const wasRunning = useRef(false);
  useEffect(() => {
    if (running === undefined) return;
    if (wasRunning.current && !running) {
      reset(); // why an earlier start was refused no longer matters
      onFinished();
      queryClient.invalidateQueries({ queryKey: ['hdcAgeAnnualReference'] });
      queryClient.invalidateQueries({ queryKey: ['hdcFullyImmunized'] });
    }
    wasRunning.current = running;
  }, [running, reset, onFinished, queryClient]);

  const isBusy = start.isPending || running === true;
  return (
    <section
      aria-labelledby="opendata-sync"
      className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 text-sm">
        <h3 id="opendata-sync" className="font-semibold text-slate-900">
          ข้อมูลรวม HDC OpenData
        </h3>
        <p role="status" className="mt-1 text-slate-600">
          {sync.data
            ? describe(sync.data)
            : sync.isError
              ? 'อ่านสถานะการซิงค์ไม่ได้'
              : 'กำลังอ่านสถานะการซิงค์...'}
        </p>
        {start.isError && !isBusy && (
          <p role="alert" className="mt-1 text-red-600">
            {refusalText(start.error)}
          </p>
        )}
      </div>
      <Button
        className="w-full sm:w-auto"
        disabled={isBusy || sync.isPending}
        onClick={() => start.mutate()}
      >
        <RefreshCw aria-hidden className={isBusy ? 'motion-safe:animate-spin' : undefined} />
        ซิงค์ HDC OpenData ตอนนี้
      </Button>
    </section>
  );
}
