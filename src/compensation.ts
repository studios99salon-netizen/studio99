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

export interface CompensationInput {
  salaryPaise: number;
  targets: TargetInput[];
}

export interface Compensation {
  month: string;
  salaryPaise: number;
  targets: Target[];
  targetsMet: number;
  earnedBonusPaise: number;
  grossPaise: number;
}

export interface CompensationResponse {
  month: string;
  compensation: Compensation | null;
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
  phone: string;
  role: 'admin' | 'staff';
  active: boolean;
  branch: string | null;
  dateOfBirth: string | null;
  age: number | null;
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
  totals: { people: number; payrollPaise: number; bonusPaise: number; targetQuantity: number; completedQuantity: number; withoutPay: number };
}
