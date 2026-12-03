'use client';

import useSWR from 'swr';
import type { AdminUser } from '../../api';
import type { GoalsResponse } from '../../compensation';
import Dialog from '../../components/Dialog';
import { GoalList } from '../../components/GoalsCard';

/** Read-only: employees set and update their own goals. */
export default function EmployeeGoals({ person, onClose }: { person: AdminUser; onClose: () => void }) {
  const { data, error, mutate } = useSWR<GoalsResponse, Error>(`/api/admin/users/${person.id}/goals`);
  const open = data?.goals.filter((g) => !g.done) ?? [];
  const done = data?.goals.filter((g) => g.done) ?? [];
  return <Dialog label={`Goals for ${person.name}`} onClose={onClose}>
    <div className="dialog-form">
      <h2>Goals</h2>
      <p>{person.name}{data && <span className="muted"> · {open.length} open · {done.length} done</span>}</p>
      {error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
        : !data ? <p className="muted" role="status">Loading goals…</p>
        : data.goals.length === 0 ? <p className="muted">{person.name} hasn’t set any goals yet. Employees add their own in Profile.</p>
        : <>
          {open.length > 0 && <GoalList goals={open} label="Open goals" />}
          {done.length > 0 && <><p className="group-label goals-done-label">Done</p><GoalList goals={done} label="Finished goals" /></>}
        </>}
      <button className="btn secondary" type="button" onClick={onClose}>Close</button>
    </div>
  </Dialog>;
}
