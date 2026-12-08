'use client';

import { useRef, useState, type FormEvent } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { ApiError, api, type AdminUser, type Task, type TaskStatus } from '../../api';
import Dialog from '../../components/Dialog';
import Icon from '../../components/Icon';
import { ToolAction, ToolListSkeleton, ToolPane } from '../dashboard/ToolPage';
import { taskTime } from '../../components/TaskCards';
import { formatDay } from '../../format';
import { taskStatusLabel, taskStatusTone, useAdminTasks } from '../../work-data';

const STATUSES: TaskStatus[] = ['backlog', 'in_progress', 'on_hold', 'done'];
const empty = { title: '', description: '', dueDate: '', startTime: '', endTime: '', assigneeId: '' };

export default function AdminTasks() {
  const { data, error, mutate } = useAdminTasks();
  const { data: people, error: peopleError, mutate: refreshPeople } = useSWR<{ users: AdminUser[] }, Error>('/api/admin/users');
  const { mutate: refreshAll } = useSWRConfig();
  const [form, setForm] = useState(empty);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [working, setWorking] = useState<number | null>(null);
  const [removing, setRemoving] = useState<Task | null>(null);

  // An admin can assign tasks to themselves, so their own task list must follow these changes too.
  const refresh = () => Promise.all([mutate(), refreshAll('/api/tasks')]);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (pending.current) return;
    if (form.startTime && form.endTime && form.endTime <= form.startTime) { setFailure('The end time must be after the start time.'); return; }
    pending.current = true; setBusy(true); setFailure(null);
    try {
      await api('/api/admin/tasks', { method: 'POST', body: JSON.stringify({
        title: form.title, description: form.description, dueDate: form.dueDate || null,
        startTime: form.startTime || null, endTime: form.endTime || null, assigneeId: form.assigneeId ? Number(form.assigneeId) : null,
      }) });
      setForm(empty);
      await refresh();
    } catch (err) { setFailure((err as ApiError).message); } finally { pending.current = false; setBusy(false); }
  };

  const update = async (t: Task, patch: Partial<Pick<Task, 'status'>> & { assigneeId?: number | null }) => {
    if (working !== null) return;
    setWorking(t.id); setFailure(null);
    // Show the change at once; the server's copy replaces it (or rolls it back) when the request settles.
    const optimistic = { ...t, ...(patch.status ? { status: patch.status } : {}),
      ...(patch.assigneeId !== undefined ? { assignee: patch.assigneeId === null ? null : { id: patch.assigneeId, name: people?.users.find((u) => u.id === patch.assigneeId)?.name ?? '' } } : {}) };
    try {
      await mutate(async (current) => {
        const { task } = await api<{ task: Task }>(`/api/admin/tasks/${t.id}`, { method: 'PATCH', body: JSON.stringify(patch) });
        return { tasks: (current?.tasks ?? []).map((x) => (x.id === t.id ? task : x)) };
      }, { optimisticData: (current) => ({ tasks: (current?.tasks ?? []).map((x) => (x.id === t.id ? optimistic : x)) }), rollbackOnError: true, revalidate: false });
      void refreshAll('/api/tasks');
    } catch (err) { setFailure((err as ApiError).message); } finally { setWorking(null); }
  };

  const remove = async () => {
    if (!removing || pending.current) return;
    pending.current = true; setBusy(true); setFailure(null);
    try { await api(`/api/admin/tasks/${removing.id}`, { method: 'DELETE' }); setRemoving(null); await refresh(); }
    catch (err) { setFailure((err as ApiError).message); } finally { pending.current = false; setBusy(false); }
  };

  const active = people?.users.filter((u) => u.active) ?? [];
  // Keep a task's current assignee selectable even after they are deactivated or before people load.
  const assigneeOptions = (t: Task) => (t.assignee && !active.some((u) => u.id === t.assignee!.id) ? [{ id: t.assignee.id, name: `${t.assignee.name} (inactive)` }, ...active] : active);

  return <div>
    {failure && !removing && <p className="error" role="alert">{failure}</p>}
    <div className="admin-columns"><ToolPane title="All tasks">
      {error && !data ? <div className="error" role="alert">{error.message}<ToolAction kind="retry" onClick={() => void mutate()}>Try again</ToolAction></div>
        : !data ? <ToolListSkeleton label="Loading tasks" />
        : data.tasks.length === 0 ? <div className="empty-card"><p>No tasks yet. Add the first one.</p></div>
        : <ul className="request-list admin-list">{data.tasks.map((t) => <li key={t.id} className="request-item">
            <div className="item-head"><strong>{t.title}</strong><span className={`pill ${taskStatusTone[t.status]}`}>{taskStatusLabel[t.status]}</span></div>
            <p className="muted small">{[t.assignee?.name ?? 'Unassigned', t.dueDate && formatDay(t.dueDate), taskTime(t)].filter(Boolean).join(' · ')}</p>
            {t.description && <p className="item-body">{t.description}</p>}
            <div className="item-controls">
              <label><span className="sr-only">Status of {t.title}</span><select value={t.status} disabled={working === t.id} onChange={(e) => void update(t, { status: e.target.value as TaskStatus })}>{STATUSES.map((s) => <option key={s} value={s}>{taskStatusLabel[s]}</option>)}</select></label>
              <label><span className="sr-only">Assignee of {t.title}</span><select value={t.assignee?.id ?? ''} disabled={working === t.id || !people} onChange={(e) => void update(t, { assigneeId: e.target.value ? Number(e.target.value) : null })}><option value="">Unassigned</option>{assigneeOptions(t).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
              <ToolAction type="button" kind="danger" disabled={working === t.id || busy} onClick={() => { setFailure(null); setRemoving(t); }}>Delete</ToolAction>
            </div>
          </li>)}</ul>}
    </ToolPane>
    <ToolPane title="New task" i={1} onSubmit={create} submit={{ label: busy && !removing ? 'Adding…' : 'Add task', disabled: busy }}>
      <label>Title<input required maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="What needs doing?" /></label>
      <label>Details<textarea rows={3} maxLength={1000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Optional" /></label>
      <div className="when-fields"><label>Due date<input type="date" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></label><label>Start<input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} /></label><label>End<input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} /></label></div>
      <label>Assign to<select value={form.assigneeId} onChange={(e) => setForm({ ...form, assigneeId: e.target.value })}><option value="">Unassigned</option>{active.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></label>
      {peopleError && !people && <div className="error" role="alert">Could not load assignees. <ToolAction kind="retry" type="button" onClick={() => void refreshPeople()}>Try again</ToolAction></div>}
    </ToolPane></div>
    {removing && <Dialog label="Delete task" onClose={() => { setRemoving(null); setFailure(null); }} dismissible={!busy}><div className="dialog-form"><div className="section-heading"><h2>Delete task?</h2><button autoFocus className="icon-button" disabled={busy} onClick={() => { setRemoving(null); setFailure(null); }} aria-label="Cancel deleting the task"><Icon name="close" /></button></div><p>{removing.title}</p><p className="muted">This can’t be undone.</p>{failure && <p className="error" role="alert">{failure}</p>}<ToolAction kind="danger" appClassName="btn danger" disabled={busy} onClick={() => void remove()}>{busy ? 'Deleting…' : 'Delete task'}</ToolAction></div></Dialog>}
  </div>;
}
