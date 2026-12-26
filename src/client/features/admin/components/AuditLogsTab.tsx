import { useCallback, useEffect, useState } from 'react';
import type { AuditEvent } from '@shared/auditLog';
import { fetchAuditLog } from '../../../shared/lib/api';
import { errorMessage } from '../../../shared/utils/errorMessage';
import { DataTable } from './data-table';
import { auditColumns } from './columns-audit';
import { BackupCard } from './BackupStatus';
import { OpenDataSyncControl } from './OpenDataSyncControl';
import { ScrollText } from 'lucide-react';

export function AuditLogsTab({ isSuperadmin = false }: { isSuperadmin?: boolean }) {
  const [logs, setLogs] = useState<AuditEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(() => {
    fetchAuditLog()
      .then((events) => {
        setLogs(events);
        setError(null);
      })
      .catch((err) => setError(errorMessage(err, 'Failed to load audit logs')))
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <ScrollText className="w-5 h-5 text-slate-400" />
            ประวัติการทำงานของระบบ (Audit Logs)
          </h2>
          <p className="text-sm text-slate-500 mt-1">ตรวจสอบประวัติการแก้ไขข้อมูลและการกระทำของแอดมิน</p>
        </div>
      </div>

      {isSuperadmin && <OpenDataSyncControl onFinished={loadLogs} />}
      {isSuperadmin && <BackupCard />}

      {error && (
        <div className="bg-red-50 border border-red-100 text-red-600 p-4 rounded-xl text-sm font-medium">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-2xl shadow-sm overflow-hidden">
        <DataTable
          columns={auditColumns}
          data={logs}
          isLoading={isLoading}
          searchKey="email"
          searchPlaceholder="ค้นหาประวัติจากอีเมล..."
          meta={{}}
        />
      </div>
    </div>
  );
}
