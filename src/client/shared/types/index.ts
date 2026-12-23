export type { EpiRecord, InapplicableRule, VaccineStatus } from '@shared/vaccine/types';

export type UserRole = 'user' | 'admin' | 'superadmin';

export type UserStatus = 'pending' | 'approved' | 'rejected';

export interface User {
  id: string;
  google_id: string;
  email: string;
  name: string;
  hoscode: string;
  role: UserRole;
  status: UserStatus;
  created_at: Date | string;
  last_login?: Date | string;
}

export interface Facility {
  hoscode: string;
  hosname: string;
  is_active: boolean;
}

export interface AuditLog {
  log_id: string;
  user_id: string;
  email: string;
  action: string;
  details: string;
  timestamp: Date | string;
}
