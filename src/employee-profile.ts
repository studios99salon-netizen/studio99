import type { AttendanceRecord, Task, WorkRequest } from './api';
import type { MailboxState } from './company-email';
import type { Compensation, Goal } from './compensation';
import type { Consent } from './consent';
import type { EmployeeDetails } from './employee-details';

export type DayKind = 'present' | 'absent' | 'leave' | 'remote' | 'off' | 'not-started' | 'upcoming' | 'pending';
export interface PersonDay { date: string; kind: DayKind; note: string | null }

/** Everything the owner can see about one employee (GET /api/admin/employees/:id). */
export interface EmployeeProfile {
  month: string;
  today: string;
  timezone: string;
  employee: {
    id: number; name: string; email: string; username: string | null; phone: string; role: 'admin' | 'staff'; access: 'admin' | 'manager' | 'staff';
    active: boolean; hasPassword?: boolean; createdAt: number; siteId?: number | null; branch: string | null; managedSiteIds?: number[]; managedBranches: string[];
    dateOfBirth: string | null; age: number | null; faceEnrolled: boolean; facePhoto?: boolean; faceEnrolledAt: number | null;
    consent: Consent; mailbox: MailboxState;
    details: EmployeeDetails;
  };
  compensation: Compensation | null;
  attendance: {
    records: AttendanceRecord[]; daysPresent: number; lateDays: number; workMinutes: number; manualDays: number;
    /** Every day of the month (worker/calendar.ts). Optional so older responses still read. */
    days?: PersonDay[];
    workingDays?: number; absentDays?: number; leaveDays?: number; remoteDays?: number; offDays?: number;
  };
  goals: Goal[];
  requests: WorkRequest[];
  tasks: Task[];
  devices: { device: string | null; platform: 'android' | 'web' | null; appVersion: string | null; place: string | null; signedInAt: number | null; lastSeenAt: number | null }[];
}
