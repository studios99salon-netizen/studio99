/**
 * The HR record an admin keeps for each employee, beyond their login: what they do, when they joined and who to call
 * in an emergency. Shared by the dashboard's forms and the API's checks (worker/employee-details.ts).
 */
export interface EmployeeDetails {
  phone: string;
  /** What they do at the salon, such as "Senior stylist" or "Receptionist". */
  jobTitle: string;
  /** YYYY-MM-DD, the first day they worked here. */
  joinedOn: string | null;
  dateOfBirth: string | null;
  address: string;
  emergencyName: string;
  emergencyPhone: string;
  /** Anything else the owner wants to remember: skills, ID checked, uniform size. Admins only. */
  notes: string;
}

export const DETAIL_LIMITS = { jobTitle: 80, address: 300, emergencyName: 100, notes: 1000 } as const;

/** The same rule the employee's own Profile uses for their phone. */
export const PHONE_RE = /^(?=.*\d)[+\d ().-]{3,32}$/;

/** Common salon roles, offered as suggestions; any title can be typed. */
export const JOB_TITLES = [
  'Hair stylist', 'Senior stylist', 'Junior stylist', 'Colourist', 'Barber', 'Beautician', 'Makeup artist',
  'Nail technician', 'Spa therapist', 'Trainee', 'Receptionist', 'Salon manager', 'Housekeeping',
];

export const EMPTY_DETAILS: EmployeeDetails = {
  phone: '', jobTitle: '', joinedOn: null, dateOfBirth: null, address: '', emergencyName: '', emergencyPhone: '', notes: '',
};

/** Whole years and months since joining, such as "2 years 3 months", or null before they start. */
export function tenure(joinedOn: string | null, today: string): string | null {
  if (!joinedOn || joinedOn > today) return null;
  const [jy, jm, jd] = joinedOn.split('-').map(Number);
  const [ty, tm, td] = today.split('-').map(Number);
  let months = (ty - jy) * 12 + (tm - jm) - (td < jd ? 1 : 0);
  if (months < 1) return 'Less than a month';
  const years = Math.floor(months / 12);
  months %= 12;
  return [years && `${years} year${years === 1 ? '' : 's'}`, months && `${months} month${months === 1 ? '' : 's'}`].filter(Boolean).join(' ');
}
