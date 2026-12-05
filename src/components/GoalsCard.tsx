'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import useSWR from 'swr';
import { api } from '../api';
import type { Goal, GoalInput, GoalsResponse } from '../compensation';
import Dialog from './Dialog';
import Icon from './Icon';

const quantity = new Intl.NumberFormat('en-IN');
const shortDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const formatDay = (day: string) => shortDate.format(new Date(`${day}T00:00:00Z`));
const today = () => new Date().toLocaleDateString('en-CA');
/** Taps on + and − are gathered for this long, then saved as one change. */
const STEP_SAVE_DELAY_MS = 500;

const sample: Goal[] = [
  { id: 1, title: 'Sell 15 hair-care kits', targetQuantity: 15, progress: 9, dueDate: '2026-01-31', done: false, doneAt: null, createdAt: 0 },
  { id: 2, title: 'Finish the balayage course', targetQuantity: null, progress: 0, dueDate: '2026-02-15', done: false, doneAt: null, createdAt: 0 },
  { id: 3, title: 'Get 10 five-star reviews', targetQuantity: 10, progress: 10, dueDate: null, done: true, doneAt: 1, createdAt: 0 },
];

function DueLabel({ goal }: { goal: Goal }) {
  if (!goal.dueDate) return null;
  if (!goal.done && goal.dueDate < today()) return <span className="tag bad small-pill">Overdue · {formatDay(goal.dueDate)}</span>;
  return <span>Due {formatDay(goal.dueDate)}</span>;
}

/** The goal rows, shared by the employee's card (editable) and the admin's read-only view. */
export function GoalList({ goals, label, onOpen, onStep, onToggle }: {
  goals: Goal[];
  label: string;
  onOpen?: (goal: Goal) => void;
  onStep?: (goal: Goal, delta: number) => void;
  onToggle?: (goal: Goal) => void;
}) {
  return <ul className="goal-list" aria-label={label}>{goals.map((goal) => {
    const counted = goal.targetQuantity !== null;
    const title = onOpen
      ? <button type="button" className="goal-title" onClick={() => onOpen(goal)} aria-label={`Edit goal: ${goal.title}`}>{goal.title}</button>
      : <strong className="goal-title">{goal.title}</strong>;
    return <li key={goal.id} className={`goal-row ${goal.done ? 'is-done' : ''}`}>
      {!counted && (onToggle
        ? <button type="button" className="goal-check" aria-pressed={goal.done} onClick={() => onToggle(goal)} aria-label={goal.done ? `Mark “${goal.title}” as not done` : `Mark “${goal.title}” as done`}>{goal.done && <Icon name="check" size={16} />}</button>
        : <span className="goal-check" aria-hidden="true">{goal.done && <Icon name="check" size={16} />}</span>)}
      <div className="goal-main">
        {title}
        <div className="meta">
          {counted && <span className="goal-count">{quantity.format(goal.progress)} of {quantity.format(goal.targetQuantity!)}</span>}
          {goal.done ? <span className="tag green small-pill">Done</span> : <DueLabel goal={goal} />}
        </div>
        {counted && <progress aria-label={`${goal.title} progress`} value={Math.min(goal.progress, goal.targetQuantity!)} max={goal.targetQuantity!} />}
      </div>
      {counted && !goal.done && onStep && <div className="goal-stepper" role="group" aria-label={`Change progress for ${goal.title}`}>
        <button type="button" className="icon-button" disabled={goal.progress <= 0} onClick={() => onStep(goal, -1)} aria-label="One less"><Icon name="minus" /></button>
        <button type="button" className="icon-button filled" onClick={() => onStep(goal, 1)} aria-label="One more"><Icon name="plus" /></button>
      </div>}
    </li>;
  })}</ul>;
}

function GoalForm({ goal, onClose, onSaved, onDeleted }: {
  goal: Goal | null;
  onClose: () => void;
  onSaved: (goal: Goal, created: boolean) => void;
  onDeleted: (goal: Goal) => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [counted, setCounted] = useState(goal ? goal.targetQuantity !== null : true);

  const run = async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try { await work(); } catch (err) { setError((err as Error).message); } finally { pending.current = false; setBusy(false); }
  };
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const values: GoalInput & { progress?: number } = {
      title: String(form.get('title')),
      targetQuantity: counted ? Number(form.get('targetQuantity')) : null,
      dueDate: String(form.get('dueDate') ?? '') || null,
      ...(goal && counted && form.has('progress') ? { progress: Number(form.get('progress')) } : {}),
    };
    void run(async () => {
      const { goal: saved } = goal
        ? await api<{ goal: Goal }>(`/api/goals/${goal.id}`, { method: 'PATCH', body: JSON.stringify(values) })
        : await api<{ goal: Goal }>('/api/goals', { method: 'POST', body: JSON.stringify(values) });
      onSaved(saved, !goal);
    });
  };
  const remove = () => void run(async () => {
    await api(`/api/goals/${goal!.id}`, { method: 'DELETE' });
    onDeleted(goal!);
  });

  return <Dialog label={goal ? 'Edit goal' : 'New goal'} onClose={onClose} dismissible={!busy}>
    <form className="dialog-form" onSubmit={save}>
      <h2>{goal ? 'Edit goal' : 'New goal'}</h2>
      <label>Goal<input autoFocus={!goal} name="title" required maxLength={100} placeholder="Sell 15 hair-care kits" defaultValue={goal?.title} disabled={busy} /></label>
      <div className="segmented goal-kind" role="group" aria-label="How you track this goal">
        <button type="button" aria-pressed={counted} className={counted ? 'selected' : ''} disabled={busy} onClick={() => setCounted(true)}>Count to a number</button>
        <button type="button" aria-pressed={!counted} className={!counted ? 'selected' : ''} disabled={busy} onClick={() => setCounted(false)}>Done or not</button>
      </div>
      {counted && <div className="when-fields two">
        <label>Target<input name="targetQuantity" type="number" inputMode="numeric" min="1" max="999999999" required defaultValue={goal?.targetQuantity ?? ''} disabled={busy} /></label>
        {goal && <label>Progress so far<input name="progress" type="number" inputMode="numeric" min="0" max="999999999" required defaultValue={goal.progress} disabled={busy} /></label>}
      </div>}
      <label>Due date (optional)<input name="dueDate" type="date" defaultValue={goal?.dueDate ?? ''} disabled={busy} /></label>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : goal ? 'Save goal' : 'Add goal'}</button>
      <button className="btn secondary" type="button" disabled={busy} onClick={onClose}>Cancel</button>
      {goal && (confirmDelete
        ? <div className="goal-delete-confirm" role="group" aria-label="Confirm delete">
            <p className="small">Delete this goal? This can’t be undone.</p>
            <button type="button" className="btn danger compact" disabled={busy} onClick={remove}>Delete goal</button>
            <button type="button" className="btn secondary compact" disabled={busy} onClick={() => setConfirmDelete(false)}>Keep it</button>
          </div>
        : <button type="button" className="link danger goal-delete" disabled={busy} onClick={() => setConfirmDelete(true)}>Delete goal</button>)}
    </form>
  </Dialog>;
}

export default function GoalsCard({ preview }: { preview: boolean }) {
  const { data, error, mutate } = useSWR<GoalsResponse, Error>(preview ? null : '/api/goals');
  const [editing, setEditing] = useState<Goal | 'new' | null>(null);
  const [status, setStatus] = useState('');
  const [stepError, setStepError] = useState('');
  // Progress the person has tapped to but not saved yet, by goal id.
  const [drafts, setDrafts] = useState<Record<number, number>>({});
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const latest = useRef(drafts);
  latest.current = drafts;

  const replace = (goal: Goal) => mutate((current) => current && { goals: current.goals.map((g) => (g.id === goal.id ? goal : g)) }, { revalidate: false });

  const saveProgress = async (goal: Goal) => {
    timers.current.delete(goal.id);
    const progress = latest.current[goal.id];
    if (progress === undefined) return;
    try {
      const { goal: saved } = await api<{ goal: Goal }>(`/api/goals/${goal.id}`, { method: 'PATCH', body: JSON.stringify({ progress }) });
      await replace(saved);
      if (saved.done) setStatus(`Goal complete: ${saved.title}`);
      // Keep any newer taps that arrived while this save was in flight.
      setDrafts(({ [goal.id]: sent, ...rest }) => (sent === progress ? rest : { ...rest, [goal.id]: sent }));
    } catch (err) {
      setDrafts(({ [goal.id]: _dropped, ...rest }) => rest);
      setStepError((err as Error).message);
    }
  };
  const step = (goal: Goal, delta: number) => {
    setStepError('');
    setStatus('');
    setDrafts((d) => ({ ...d, [goal.id]: Math.max(0, (d[goal.id] ?? goal.progress) + delta) }));
    clearTimeout(timers.current.get(goal.id));
    timers.current.set(goal.id, setTimeout(() => void saveProgress(goal), STEP_SAVE_DELAY_MS));
  };
  // Save unsent taps when leaving the screen rather than dropping them.
  useEffect(() => () => {
    for (const [id, timer] of timers.current) {
      clearTimeout(timer);
      const progress = latest.current[id];
      if (progress !== undefined) void api(`/api/goals/${id}`, { method: 'PATCH', body: JSON.stringify({ progress }) }).catch(() => {});
    }
  }, []);

  const toggle = async (goal: Goal) => {
    setStepError('');
    setStatus('');
    const flipped = { ...goal, done: !goal.done };
    try {
      await mutate(async (current) => {
        const { goal: saved } = await api<{ goal: Goal }>(`/api/goals/${goal.id}`, { method: 'PATCH', body: JSON.stringify({ done: flipped.done }) });
        return current && { goals: current.goals.map((g) => (g.id === goal.id ? saved : g)) };
      }, { optimisticData: (current) => ({ goals: (current?.goals ?? []).map((g) => (g.id === goal.id ? flipped : g)) }), rollbackOnError: true, revalidate: false });
      if (flipped.done) setStatus(`Goal complete: ${goal.title}`);
    } catch (err) {
      setStepError((err as Error).message);
    }
  };

  const goals = (preview ? sample : data?.goals)?.map((g) => {
    const progress = drafts[g.id];
    return progress === undefined || g.targetQuantity === null ? g : { ...g, progress };
  });
  const open = goals?.filter((g) => !g.done) ?? [];
  const done = goals?.filter((g) => g.done) ?? [];
  const interactive = !preview;

  return <section className="card goals-card" aria-labelledby="goals-heading">
    <div className="compensation-header">
      <div><h2 id="goals-heading">My goals</h2><p className="muted small">{goals ? `${open.length} open · ${done.length} done` : 'Goals you set for yourself'}</p></div>
      {interactive && <button className="text-button" disabled={!data} onClick={() => { setStatus(''); setEditing('new'); }}><Icon name="plus" size={16} />Add goal</button>}
    </div>
    <p className="sr-only" role="status">{status}</p>
    {stepError && <p className="error" role="alert">{stepError}</p>}
    {error ? <p className="error" role="alert">{error.message}<button className="link" onClick={() => void mutate()}>Try again</button></p>
      : !goals ? <p className="muted" role="status">Loading goals…</p>
      : goals.length === 0 ? <div className="goals-empty"><strong>No goals yet</strong><span className="muted small">Add something you want to achieve, like a course to finish or a number of product sales. Your admin and branch manager can see your goals.</span></div>
      : <>
        {open.length > 0 ? <GoalList goals={open} label="Open goals" onOpen={interactive ? setEditing : undefined} onStep={interactive ? step : undefined} onToggle={interactive ? (g) => void toggle(g) : undefined} />
          : <p className="muted small">Every goal is done. Add a new one when you’re ready.</p>}
        {done.length > 0 && <>
          <p className="group-label goals-done-label">Done</p>
          <GoalList goals={done} label="Finished goals" onOpen={interactive ? setEditing : undefined} onToggle={interactive ? (g) => void toggle(g) : undefined} />
        </>}
      </>}
    {editing && <GoalForm goal={editing === 'new' ? null : editing} onClose={() => setEditing(null)}
      onSaved={(goal, created) => {
        void mutate((current) => current && { goals: created ? [...current.goals, goal] : current.goals.map((g) => (g.id === goal.id ? goal : g)) }, { revalidate: true });
        setStatus(created ? `Goal added: ${goal.title}` : `Goal saved: ${goal.title}`);
        setEditing(null);
      }}
      onDeleted={(goal) => {
        void mutate((current) => current && { goals: current.goals.filter((g) => g.id !== goal.id) }, { revalidate: false });
        setStatus(`Goal deleted: ${goal.title}`);
        setEditing(null);
      }} />}
  </section>;
}
