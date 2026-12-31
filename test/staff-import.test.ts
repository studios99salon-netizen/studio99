import { describe, expect, it } from 'vitest';
import type { EmployeeOverview } from '../src/compensation';
import { changesFor, issuesIn, matchPerson, readCell, readDate, readStaff, toPerson, type StaffField } from '../src/staff-import';

const ctx = { today: '2026-12-28', sites: [{ id: 1, name: 'Chikkajala' }, { id: 2, name: 'Koramangala' }] };
const person = (id: number, name: string, over: Partial<EmployeeOverview> = {}, salaryPaise: number | null = 2_000_000, paidAt: number | null = null) => ({
  id, name, email: `p${id}@salon99.studio`, username: `p${id}`, phone: '98450 11111', role: 'staff', active: true, branch: 'Chikkajala', dateOfBirth: null, age: 30,
  gender: 'female', jobTitle: 'Beautician', joinedOn: null, daysPresent: 0, targetQuantity: 0, completedQuantity: 0,
  compensation: salaryPaise === null ? null : { salaryPaise, paidAt }, ...over,
}) as EmployeeOverview;
const read = (head: string[], ...rows: string[][]) => readStaff([{ name: 'Sheet1', rows: [head, ...rows] }]);
const row = (cells: Partial<Record<StaffField, string>>, name = 'Asha Verma', sheet = 'Sheet1') => ({ key: 0, name, sheet, login: '', cells });

describe('columns', () => {
  it('finds names after an employee ID, and tidies them', () => {
    expect(read(['Employee ID', 'Full name', 'Salary'], ['E123', 'PRIYA RAO', '25000']).rows).toMatchObject([{ name: 'Priya Rao', cells: { salary: '25000' } }]);
  });
  it('takes the new salary, never the old one or another pay column', () => {
    expect(read(['Name', 'Old salary', 'Salary', 'New salary'], ['Asha', '1', '2', '3']).rows[0].cells.salary).toBe('3');
    expect(read(['Name', 'Previous Salary', 'Payment mode', 'Net pay'], ['Asha', '1', 'UPI', '3'])).toMatchObject({ rows: [{ cells: {} }], unread: ['Previous Salary', 'Payment mode', 'Net pay'] });
  });
  it('reads the app’s own payroll export by its base salary', () => {
    const f = read(['Month', 'Name', 'Email', 'Job title', 'Branch', 'Working days', 'Work from home days', 'Base salary', 'Day’s pay', 'Overtime pay', 'Net pay'],
      ['2026-12', 'Asha', 'P1@salon99.studio', 'Beautician', 'Chikkajala', '26', '0', '25000.00', '833.33', '0', '24000']);
    expect(f.rows[0]).toMatchObject({ login: 'p1@salon99.studio', cells: { salary: '25000.00', jobTitle: 'Beautician', branch: 'Chikkajala' } });
  });
  it('leaves account, ID and emergency numbers out of the phone', () => {
    expect(read(['Name', 'Account number', 'Employee number', 'Emergency contact', 'Mobile no'], ['Asha', '1', '2', '3', '4']).rows[0].cells).toEqual({ phone: '4' });
  });
  it('skips totals and counts rows without a name', () => {
    expect(read(['Name', 'Salary'], ['Asha', '1'], ['', '500'], ['Total', '501'])).toMatchObject({ rows: [{ name: 'Asha' }], nameless: 1 });
  });
});

describe('cells', () => {
  it('reads dates the way they are written here, and as Excel stores them', () => {
    for (const d of ['45356', '2024-03-05', '05/03/2024', '5-3-24', '5 Mar 2024', '05-Mar-24', 'March 5, 2024']) expect(readDate(d, ctx.today)).toBe('2024-03-05');
    expect(readDate('12/05/98', ctx.today)).toBe('1998-05-12');
    for (const d of ['31/02/2024', '03/25/2024', 'soon']) expect(readDate(d, ctx.today)).toBeNull();
  });
  it('reports what can’t be used and ignores empty cells', () => {
    const bad = row({ salary: '25k', phone: '98450', gender: 'F.', age: '200', dateOfBirth: '01/01/2024', branch: 'Mysore' });
    expect(issuesIn(bad, ctx).map((i) => i.field).sort()).toEqual(['age', 'branch', 'dateOfBirth', 'phone', 'salary']);
    expect(issuesIn(row({ salary: '', phone: '-' }), ctx)).toEqual([]);
    expect(readCell('salary', '₹', ctx)).toHaveProperty('error');
    expect(readCell('salary', 'Rs. 35,000/-', ctx)).toEqual({ value: 3_500_000 });
    expect(readCell('phone', '9.19845011111E11', ctx)).toEqual({ value: '919845011111' });
  });
});

describe('who a row is', () => {
  const team = [person(1, 'Asha Verma'), person(2, 'Priya', { phone: '90000 00002' }), person(3, 'Priya', { phone: '90000 00003' }), person(4, 'Old Hand', { active: false })];
  const who = (name: string, cells = {}, login = '') => matchPerson({ ...row(cells, name), login }, team);
  it('matches by login, name, or phone when names repeat', () => {
    expect(who('ASHA  verma').id).toBe(1);
    expect(who('Someone', {}, 'p2').id).toBe(2);
    expect(who('Priya', { phone: '+91 9000000003' }).id).toBe(3);
  });
  it('asks instead of guessing', () => {
    expect(who('Priya')).toEqual({ id: null, maybe: [2, 3] });
    expect(who('Asha Varma')).toEqual({ id: null, maybe: [1] });
    expect(who('Asha')).toEqual({ id: null, maybe: [1] });
    expect(who('Meena Iyer')).toEqual({ id: null, maybe: [] });
  });
});

describe('changes', () => {
  it('lists only what differs', () => {
    const same = row({ salary: '20,000', jobTitle: 'BEAUTICIAN', phone: '+91-98450-11111', gender: 'F', age: '30', branch: 'chikkajala' });
    expect(changesFor(same, person(1, 'Asha Verma'), ctx)).toEqual([]);
    const c = changesFor(row({ salary: '25000', jobTitle: 'manager', joinedOn: '5/3/2024' }), person(1, 'Asha Verma'), ctx);
    expect(c.map((x) => x.patch)).toEqual([{ salaryPaise: 2_500_000 }, { jobTitle: 'Salon manager' }, { joinedOn: '2024-03-05' }]);
    expect(c.every((x) => !x.warning)).toBe(true);
  });
  it('warns about salaries that look wrong, paid months and people who left', () => {
    const warn = (salary: string, p = person(1, 'Asha Verma')) => changesFor(row({ salary }), p, ctx)[0].warning;
    expect(warn('250000')).toMatch(/extra digit/);
    expect(warn('2500')).toMatch(/missing digit/);
    expect(warn('0')).toMatch(/zero/);
    expect(warn('25', person(1, 'A', {}, null))).toMatch(/Very low/);
    expect(warn('25000', person(1, 'A', {}, 2_000_000, 1))).toMatch(/already marked paid/);
    expect(warn('25000', person(1, 'A', { active: false }))).toMatch(/access was removed/);
  });
  it('only suggests a branch taken from the sheet’s name', () => {
    expect(changesFor(row({}, 'Asha Verma', 'Koramangala staff'), person(1, 'Asha Verma'), ctx)).toMatchObject([{ patch: { siteId: 2 }, warning: expect.any(String) }]);
    expect(changesFor(row({}, 'Asha Verma', 'Koramangala staff'), person(1, 'Asha Verma', { branch: null }), ctx)[0].warning).toBeUndefined();
  });
  it('prepares someone new without the cells that can’t be used', () => {
    expect(toPerson(row({ salary: '25000', phone: 'x', branch: 'Koramangala' }), ctx)).toMatchObject({ salaryPaise: 2_500_000, phone: '', siteId: 2 });
  });
});
