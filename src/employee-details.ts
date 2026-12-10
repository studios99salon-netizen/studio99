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
  /** For someone whose exact birthday isn't known: the year worked out from the age the owner typed. */
  birthYear: number | null;
  gender: Gender;
  address: string;
  emergencyName: string;
  emergencyPhone: string;
  /** Anything else the owner wants to remember: skills, ID checked, uniform size. Admins only. */
  notes: string;
}

/** '' until the owner sets it. */
export type Gender = '' | 'male' | 'female' | 'other';
export const GENDERS: { value: Exclude<Gender, ''>; label: string }[] = [
  { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'other', label: 'Other' },
];
export const genderLabel = (g: Gender | undefined | null) => GENDERS.find((x) => x.value === g)?.label ?? '';

/** The youngest and oldest age the forms accept. */
export const AGE_RANGE = { min: 14, max: 100 } as const;

export const DETAIL_LIMITS = { jobTitle: 80, address: 300, emergencyName: 100, notes: 1000 } as const;

/** The same rule the employee's own Profile uses for their phone. */
export const PHONE_RE = /^(?=.*\d)[+\d ().-]{3,32}$/;

/**
 * Salon roles, grouped by department, offered when the owner picks what someone does. Any other role can be typed;
 * roles the owner has typed before are offered too (GET /api/admin/job-titles).
 */
export const ROLE_GROUPS: { group: string; roles: string[] }[] = [
  { group: 'Hair', roles: [
    'Hair stylist', 'Senior stylist', 'Junior stylist', 'Unisex hairdresser', 'Ladies hairdresser', 'Barber', 'Master barber',
    'Colourist', 'Hair colour technician', 'Hair spa therapist', 'Hair treatment specialist', 'Keratin & smoothening specialist',
    'Hair extension specialist', 'Bridal hairstylist', 'Creative director', 'Art director',
  ] },
  { group: 'Beauty & skin', roles: [
    'Beautician', 'Senior beautician', 'Beauty therapist', 'Skin therapist', 'Facialist', 'Esthetician', 'Cosmetologist',
    'Threading specialist', 'Waxing specialist', 'Eyebrow & lash artist', 'Lash technician',
  ] },
  { group: 'Makeup & bridal', roles: ['Makeup artist', 'Bridal makeup artist', 'Saree draping artist', 'Mehendi artist'] },
  { group: 'Nails', roles: ['Nail technician', 'Nail artist', 'Manicurist', 'Pedicurist'] },
  { group: 'Spa & wellness', roles: ['Spa therapist', 'Massage therapist', 'Body therapist', 'Reflexologist'] },
  { group: 'Clinic', roles: ['Dermatologist', 'Trichologist', 'Laser technician'] },
  { group: 'Front desk & management', roles: [
    'Receptionist', 'Front desk executive', 'Customer relations executive', 'Cashier', 'Salon manager', 'Assistant manager',
    'Floor manager', 'Store & inventory manager', 'Accountant', 'Sales & marketing executive', 'Trainer / educator',
  ] },
  { group: 'Support', roles: ['Salon assistant', 'Shampoo assistant', 'Trainee', 'Apprentice', 'Helper', 'Housekeeping', 'Security guard'] },
];

export const JOB_TITLES = ROLE_GROUPS.flatMap((g) => g.roles);

export const EMPTY_DETAILS: EmployeeDetails = {
  phone: '', jobTitle: '', joinedOn: null, dateOfBirth: null, birthYear: null, gender: '', address: '', emergencyName: '', emergencyPhone: '', notes: '',
};

/**
 * Age in whole years on `today` (YYYY-MM-DD): exact from the date of birth, or from the birth year when only an age
 * was given (that can read a year high until their birthday comes round).
 */
export function ageOf(dateOfBirth: string | null | undefined, birthYear: number | null | undefined, today: string): number | null {
  const [ty, tm, td] = today.split('-').map(Number);
  if (dateOfBirth) {
    const [by, bm, bd] = dateOfBirth.split('-').map(Number);
    return ty - by - (tm < bm || (tm === bm && td < bd) ? 1 : 0);
  }
  return birthYear ? ty - birthYear : null;
}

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
