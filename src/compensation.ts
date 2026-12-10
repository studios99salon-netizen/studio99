import type { Gender } from './employee-details';
import type { PayRules } from './pay-rules';

/** Most targets one person can have in a month. */
export const MAX_TARGETS = 10;

export interface TargetInput {
  label: string;
  targetQuantity: number;
  completedQuantity: number;
  bonusPaise: number;
}

export interface Target extends TargetInput {
  targetMet: boolean;
  earnedBonusPaise: number;
}

/** Most deduction lines (advance, unpaid leave, fine…) one person can have in a month. */
export const MAX_DEDUCTIONS = 10;

/** Money taken off the month's pay, such as a salary advance already paid out or unpaid leave. */
export interface Deduction {
  label: string;
  amountPaise: number;
}

export interface CompensationInput {
  salaryPaise: number;
  targets: TargetInput[];
  deductions?: Deduction[];
}

/** How a month's salary was handed over, recorded when an admin marks it paid. */
export const PAY_METHODS = ['Bank transfer', 'UPI', 'Cash', 'Cheque'] as const;

export interface Compensation {
  month: string;
  salaryPaise: number;
  targets: Target[];
  targetsMet: number;
  earnedBonusPaise: number;
  /** One day's pay: the salary ÷ the owner's divisor (src/pay-rules.ts). */
  perDayPaise: number;
  /** Paid overtime this month, from attendance, and what it earns. */
  overtimeMinutes: number;
  overtimePaise: number;
  /** Absent working days this month, and what they take off pay (zero unless the owner takes absent days off pay). */
  absentDays: number;
  absencePaise: number;
  /** Base salary plus earned bonus plus overtime pay. */
  grossPaise: number;
  deductions: Deduction[];
  deductionsPaise: number;
  /** What the employee takes home: gross less deductions and absent days, never below zero. */
  netPaise: number;
  /** When an admin marked this month paid (ms), with how; null while unpaid. */
  paidAt: number | null;
  paidMethod: string | null;
}

export interface CompensationResponse {
  month: string;
  compensation: Compensation | null;
  /** When this month has nothing yet: the latest earlier month's pay, to start from (admins only). */
  previous?: Compensation | null;
}

/** A personal goal an employee sets for themselves. Without a target quantity it is simply done or not. */
export interface Goal {
  id: number;
  title: string;
  targetQuantity: number | null;
  progress: number;
  dueDate: string | null;
  done: boolean;
  doneAt: number | null;
  createdAt: number;
}

export interface GoalInput {
  title: string;
  targetQuantity: number | null;
  dueDate: string | null;
}

export interface GoalsResponse {
  goals: Goal[];
}

/** One row of the owner's employee overview (GET /api/admin/employees). */
export interface EmployeeOverview {
  id: number;
  name: string;
  email: string;
  /** Their sign-in name, or null for someone who still signs in with their email. */
  username: string | null;
  phone: string;
  role: 'admin' | 'staff';
  active: boolean;
  branch: string | null;
  dateOfBirth: string | null;
  age: number | null;
  gender: Gender;
  jobTitle: string;
  joinedOn: string | null;
  daysPresent: number;
  /** Null when no salary has been set for the month. */
  compensation: Compensation | null;
  /** All of the month's targets added together. */
  targetQuantity: number;
  completedQuantity: number;
}

export interface EmployeesResponse {
  month: string;
  today: string;
  employees: EmployeeOverview[];
  /** The first day attendance counts, or null while it has not started. */
  attendanceStart: string | null;
  pay: PayRules;
  fullDayMinutes: number;
  totals: {
    people: number; payrollPaise: number; bonusPaise: number; targetQuantity: number; completedQuantity: number; withoutPay: number;
    deductionsPaise: number; netPaise: number; paid: number; withPay: number; overtimePaise: number; absencePaise: number;
  };
}
