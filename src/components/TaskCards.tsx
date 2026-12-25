'use client';

import { useRef, useState } from 'react';
import type { Task, TaskStatus } from '../api';
import { useClockFormat } from '../clock-format';
import { formatDay } from '../format';
import { taskStatusLabel, taskStatusTone } from '../work-data';
import Dialog from './Dialog';
import Icon from './Icon';
import SwipeRow, { type SwipeAction } from './SwipeRow';
import { TaskCardsSkeleton } from './Skeleton';

const STATUS_ORDER: TaskStatus[] = ['backlog', 'in_progress', 'on_hold', 'done'];
export const taskTime = (t: Pick<Task, 'startTime' | 'endTime'>) => (t.startTime && t.endTime ? `${t.startTime}–${t.endTime}` : t.startTime ?? '');

interface Props {
  tasks: Task[] | undefined;
  error?: Error;
  onRetry?: () => void;
  /** When omitted the task details are read-only. */
  onStatus?: (task: Task, status: TaskStatus) => Promise<void>;
  skeletons?: number;
  emptyText?: string;
}

export default function TaskCards({ tasks, error, onRetry, onStatus, skeletons = 3, emptyText = 'No tasks assigned to you yet.' }: Props) {
  const { clock } = useClockFormat();
  const taskMeta = (t: Task) => [t.dueDate && formatDay(t.dueDate), [t.startTime, t.endTime].filter((at) => at !== null).map(clock).join('–')].filter(Boolean).join(' · ');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const openRow = useRef<(() => void) | null>(null);
  const selected = tasks?.find((t) => t.id === selectedId) ?? null;

  if (error && !tasks) return <div className="card"><p className="error" role="alert">{error.message}</p>{onRetry && <button className="btn secondary" onClick={onRetry}>Try again</button>}</div>;
  if (!tasks) return <TaskCardsSkeleton count={skeletons} />;
  if (tasks.length === 0) return <div className="empty-card"><p>{emptyText}</p></div>;

  const change = async (task: Task, status: TaskStatus) => {
    if (!onStatus || task.status === status || saving) return;
    setSaving(true);
    setFailure(null);
    try { await onStatus(task, status); } catch (e) { setFailure((e as Error).message); } finally { setSaving(false); }
  };

  // Swipe a row left for the two moves people make most; every status stays available in the details sheet.
  const swipeActions = (task: Task): SwipeAction[] => onStatus ? [
    task.status === 'done' ? { label: 'Reopen', tone: 'primary', onPress: () => void change(task, 'backlog') } : { label: 'Done', tone: 'ok', onPress: () => void change(task, 'done') },
    task.status === 'in_progress' ? { label: 'Hold', tone: 'neutral', onPress: () => void change(task, 'on_hold') } : { label: 'Start', tone: 'primary', onPress: () => void change(task, 'in_progress') },
  ] : [];

  return <>
    <ul className="task-list">
      {tasks.map((task) => <SwipeRow key={task.id} actions={swipeActions(task)} openRow={openRow}><button className={`task-row${task.status === 'done' ? ' is-done' : ''}`} onClick={() => { setFailure(null); setSelectedId(task.id); }} aria-haspopup="dialog">
        <span className="grow"><strong>{task.title}</strong>{taskMeta(task) && <span className="meta">{taskMeta(task)}</span>}</span>
        {task.status === 'on_hold' && <span className="pill">{taskStatusLabel.on_hold}</span>}
      </button></SwipeRow>)}
    </ul>
    {failure && !selected && <p className="error" role="alert" style={{ marginTop: 12 }}>{failure}</p>}
    {selected && <Dialog label="Task details" className="task-sheet" onClose={() => setSelectedId(null)}>
      <div className="section-heading"><span className={`pill ${taskStatusTone[selected.status]}`}>{taskStatusLabel[selected.status]}</span><button autoFocus className="icon-button" onClick={() => setSelectedId(null)} aria-label="Close task details"><Icon name="close" /></button></div>
      <h2>{selected.title}</h2>
      {selected.description && <p className="muted" style={{ marginTop: 8, whiteSpace: 'pre-line' }}>{selected.description}</p>}
      <dl className="task-facts">
        <dt>When</dt><dd>{taskMeta(selected) || 'No date set'}</dd>
        {selected.assignee && <><dt>Assigned to</dt><dd>{selected.assignee.name}</dd></>}
      </dl>
      {onStatus ? <>
        <p className="field-label">Status</p>
        <div className="chip-row" role="group" aria-label="Move task to" style={{ marginTop: 8 }}>
          {STATUS_ORDER.map((s) => <button key={s} className={`chip${selected.status === s ? ' selected' : ''}`} aria-pressed={selected.status === s} disabled={saving} onClick={() => void change(selected, s)}>{taskStatusLabel[s]}</button>)}
        </div>
      </> : <p className="sample-caption">Sample task · preview only.</p>}
      {failure && <p className="error" role="alert" style={{ marginTop: 12 }}>{failure}</p>}
    </Dialog>}
  </>;
}
