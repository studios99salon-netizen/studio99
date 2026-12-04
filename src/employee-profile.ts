import type { AttendanceRecord, Task, WorkRequest } from './api';
import type { MailboxState } from './company-email';
import type { Compensation, Goal } from './compensation';
import type { Consent } from './consent';

/** Everything the owner can see about one employee (GET /api/admin/employees/:id). */
export interface EmployeeProfile {
  month: string;
  today: string;
  timezone: string;
  employee: {
    id: number; name: string; email: string; phone: string; role: 'admin' | 'staff'; access: 'admin' | 'manager' | 'staff';
    active: boolean; createdAt: number; branch: string | null; managedBranches: string[];
    dateOfBirth: string | null; age: number | null; faceEnrolled: boolean; faceEnrolledAt: number | null;
    consent: Consent; mailbox: MailboxState;
  };
  compensation: Compensation | null;
  attendance: { records: AttendanceRecord[]; daysPresent: number; lateDays: number; workMinutes: number; manualDays: number };
  goals: Goal[];
  requests: WorkRequest[];
  tasks: Task[];
  devices: { device: string | null; platform: 'android' | 'web' | null; appVersion: string | null; place: string | null; signedInAt: number | null; lastSeenAt: number | null }[];
}
