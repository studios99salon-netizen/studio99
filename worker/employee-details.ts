// Checks and stores the HR record an admin keeps for an employee (src/employee-details.ts).
import { HTTPException } from 'hono/http-exception';
import { AGE_RANGE, DETAIL_LIMITS, GENDERS, PHONE_RE, type EmployeeDetails, type Gender } from '../src/employee-details';
import type { UserDoc } from './db';
import { isValidDate } from './geo';
import { text } from './protect';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function bad(message: string): never {
  throw new HTTPException(400, { message });
}

/** Optional text: '' or null clears it. */
function optional(value: unknown, label: string, max: number): string {
  if (value === null || value === undefined || (typeof value === 'string' && value.trim() === '')) return '';
  return text(value, label, { max });
}

function phone(value: unknown, label: string): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') bad(`Enter a valid ${label.toLowerCase()} or leave it blank`);
  const p = value.trim();
  if (p && !PHONE_RE.test(p)) bad(`Enter a valid ${label.toLowerCase()} or leave it blank`);
  return p;
}

/** YYYY-MM-DD between 1900 and today, or null to clear it. */
export function pastDate(value: unknown, label: string): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !DATE_RE.test(value) || !isValidDate(value)) bad(`Enter a valid ${label}`);
  if (value < '1900-01-01' || value > new Date().toISOString().slice(0, 10)) bad(`Enter a valid ${label}`);
  return value;
}

/** A joining date may be up to a year ahead, for someone who starts next month. */
function joinDate(value: unknown): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !DATE_RE.test(value) || !isValidDate(value)) bad('Enter a valid joining date');
  const limit = new Date(Date.now() + 366 * 86_400_000).toISOString().slice(0, 10);
  if (value < '1950-01-01' || value > limit) bad('Enter a valid joining date');
  return value;
}

/** A year of birth for someone the owner gave an age for, within the ages the form accepts; null clears it. */
function birthYear(value: unknown): number | null {
  if (value === null || value === '') return null;
  const year = new Date().getUTCFullYear();
  if (typeof value !== 'number' || !Number.isInteger(value) || value < year - AGE_RANGE.max - 1 || value > year - AGE_RANGE.min + 1) {
    bad(`Enter an age between ${AGE_RANGE.min} and ${AGE_RANGE.max}`);
  }
  return value;
}

function gender(value: unknown): Gender {
  if (value === null || value === '') return '';
  if (!GENDERS.some((g) => g.value === value)) bad('Choose female, male or other');
  return value as Gender;
}

type Field = keyof EmployeeDetails;
/** Fields that are null, not '', when empty. */
const NULLABLE = new Set<Field>(['joinedOn', 'dateOfBirth', 'birthYear']);
const COLUMN: Record<Field, keyof UserDoc> = {
  phone: 'phone', jobTitle: 'job_title', joinedOn: 'joined_on', dateOfBirth: 'date_of_birth', birthYear: 'birth_year', gender: 'gender', address: 'address',
  emergencyName: 'emergency_name', emergencyPhone: 'emergency_phone', notes: 'notes',
};
const LABEL: Record<Field, string> = {
  phone: 'phone', jobTitle: 'job title', joinedOn: 'joining date', dateOfBirth: 'date of birth', birthYear: 'age', gender: 'gender', address: 'address',
  emergencyName: 'emergency contact', emergencyPhone: 'emergency phone', notes: 'notes',
};

function check(field: Field, value: unknown): string | number | null {
  switch (field) {
    case 'phone': return phone(value, 'Phone number');
    case 'emergencyPhone': return phone(value, 'Emergency phone number');
    case 'jobTitle': return optional(value, 'Job title', DETAIL_LIMITS.jobTitle);
    case 'address': return optional(value, 'Address', DETAIL_LIMITS.address);
    case 'emergencyName': return optional(value, 'Emergency contact name', DETAIL_LIMITS.emergencyName);
    case 'notes': return optional(value, 'Notes', DETAIL_LIMITS.notes);
    case 'joinedOn': return joinDate(value);
    case 'dateOfBirth': return pastDate(value, 'date of birth');
    case 'birthYear': return birthYear(value);
    case 'gender': return gender(value);
  }
}

/**
 * The detail fields present in a request body, checked and turned into database columns, with a readable list of
 * what changed for the activity log. Fields left out of the body are left as they are.
 */
export function parseDetails(body: Partial<Record<Field, unknown>>, before?: UserDoc | null) {
  const set: Partial<UserDoc> = {};
  const after: Partial<EmployeeDetails> = {};
  const changed: string[] = [];
  for (const field of Object.keys(COLUMN) as Field[]) {
    if (body[field] === undefined) continue;
    const value = check(field, body[field]);
    const column = COLUMN[field];
    const old = (before?.[column] as string | number | null | undefined) ?? (NULLABLE.has(field) ? null : '');
    if (before && old === value) continue;
    (set as Record<string, unknown>)[column] = value;
    (after as Record<string, unknown>)[field] = value;
    changed.push(LABEL[field]);
  }
  // A full date of birth makes a typed age redundant.
  if (set.date_of_birth && (before?.birth_year || body.birthYear)) {
    set.birth_year = null;
    delete after.birthYear;
    const i = changed.indexOf('age');
    if (i >= 0) changed.splice(i, 1);
  }
  return { set, after, changed };
}

/** The record as the dashboard reads it. */
export function presentDetails(u: UserDoc): EmployeeDetails {
  return {
    phone: u.phone ?? '', jobTitle: u.job_title ?? '', joinedOn: u.joined_on ?? null, dateOfBirth: u.date_of_birth ?? null,
    birthYear: u.birth_year ?? null, gender: (u.gender ?? '') as Gender, address: u.address ?? '', emergencyName: u.emergency_name ?? '', emergencyPhone: u.emergency_phone ?? '', notes: u.notes ?? '',
  };
}
