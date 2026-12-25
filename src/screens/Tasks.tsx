'use client';

import { useState } from 'react';
import type { Task } from '../api';
import PageHeader from '../components/PageHeader';
import TaskCards from '../components/TaskCards';
import SmoothHeight from '../components/ui/SmoothHeight';
import PillSwitch from '../components/ui/PillSwitch';
import { previewTasks } from '../reference-data';
import { useMyTasks, useTaskStatus } from '../work-data';

type Group = 'todo' | 'doing' | 'done';
const GROUPS: { key: Group; label: string; empty: string }[] = [
  { key: 'todo', label: 'To do', empty: 'New tasks assigned to you will appear here.' },
  { key: 'doing', label: 'Doing', empty: 'Nothing in progress. Swipe a task left and tap Start when you begin it.' },
  { key: 'done', label: 'Done', empty: 'Nothing finished yet. Swipe a task left and tap Done when it is complete.' },
];
const groupOf = (t: Task): Group => (t.status === 'done' ? 'done' : t.status === 'in_progress' ? 'doing' : 'todo');

/** My tasks: one switch with counts, then the tasks of the chosen group. */
export default function Tasks({ preview = false }: { preview?: boolean }) {
  const { data, error, mutate } = useMyTasks(!preview);
  const setStatus = useTaskStatus();
  const tasks = preview ? previewTasks : data?.tasks;
  const [picked, setPicked] = useState<Group | null>(null);
  const count = (g: Group) => tasks?.filter((t) => groupOf(t) === g).length;
  // Start on what needs doing: the first group that has anything in it.
  const group = picked ?? (GROUPS.find((g) => count(g.key))?.key ?? 'todo');
  const shown = tasks?.filter((t) => groupOf(t) === group);

  return <><PageHeader title="Tasks" />
    <PillSwitch label="Show tasks" options={GROUPS.map((g) => ({ value: g.key, label: g.label, count: count(g.key) }))} value={group} onChange={setPicked} />
    <SmoothHeight><TaskCards key={group} tasks={shown} error={error} onRetry={() => void mutate()} onStatus={preview ? undefined : setStatus} emptyText={GROUPS.find((g) => g.key === group)!.empty} /></SmoothHeight>
    {preview ? <p className="muted small">Sample tasks · preview only.</p> : !!shown?.length && <p className="muted small center">Swipe a task left to update it</p>}
  </>;
}
