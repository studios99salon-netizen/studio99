'use client';

import { useState } from 'react';
import type { Task } from '../api';
import PageHeader from '../components/PageHeader';
import TaskCards from '../components/TaskCards';
import { previewTasks } from '../reference-data';
import { useMyTasks, useTaskStatus } from '../work-data';

type Group = 'todo' | 'doing' | 'done';
const GROUPS: { key: Group; label: string; tone: string; empty: string }[] = [
  { key: 'todo', label: 'To do', tone: 'accent', empty: 'Nothing waiting. New tasks from your admin will show here.' },
  { key: 'doing', label: 'In progress', tone: 'ok', empty: 'Nothing in progress. Swipe a task left and tap Start when you begin it.' },
  { key: 'done', label: 'Done', tone: 'ok', empty: 'Nothing finished yet. Swipe a task left and tap Done when it is complete.' },
];
const groupOf = (t: Task): Group => (t.status === 'done' ? 'done' : t.status === 'in_progress' ? 'doing' : 'todo');

/** My tasks: three counts that double as filters, then the tasks of the chosen group in one pane. */
export default function Tasks({ preview = false }: { preview?: boolean }) {
  const { data, error, mutate } = useMyTasks(!preview);
  const setStatus = useTaskStatus();
  const tasks = preview ? previewTasks : data?.tasks;
  const [picked, setPicked] = useState<Group | null>(null);
  const count = (g: Group) => tasks?.filter((t) => groupOf(t) === g).length ?? 0;
  // Start on what needs doing: the first group that has anything in it.
  const group = picked ?? (GROUPS.find((g) => count(g.key) > 0)?.key ?? 'todo');
  const current = GROUPS.find((g) => g.key === group)!;
  const shown = tasks?.filter((t) => groupOf(t) === group);

  return <><PageHeader illustration="tasks" title="My tasks" />
    {preview && <p className="page-intro">Sample tasks · preview only.</p>}
    <section className="section" aria-label="Tasks by status">
      <div className="stat-strip" role="group" aria-label="Show tasks">{GROUPS.map((g) => <button key={g.key} type="button" aria-pressed={group === g.key}
        className={`${count(g.key) ? g.tone : ''}${group === g.key ? ' is-picked' : ''}`} onClick={() => setPicked(g.key)}><strong>{tasks ? count(g.key) : '–'}</strong><span>{g.label}</span></button>)}</div>
    </section>
    <section className="section">
      <div className="section-heading"><h2>{current.label}</h2>{!preview && !!shown?.length && <span className="muted small">Swipe left to update</span>}</div>
      <TaskCards tasks={shown} error={error} onRetry={() => void mutate()} onStatus={preview ? undefined : setStatus} skeletons={3} emptyText={current.empty} />
    </section>
  </>;
}
