'use client';

import useSWR, { useSWRConfig } from 'swr';
import { api, type RequestCounts, type RequestStatus, type Task, type TaskStatus, type WorkRequest } from './api';

export interface RequestList { requests: WorkRequest[]; counts: RequestCounts }

export function useMyRequests(status?: RequestStatus | null, enabled = true) {
  return useSWR<RequestList, Error>(enabled ? `/api/requests${status ? `?status=${status}` : ''}` : null, { keepPreviousData: false });
}
export function useMyTasks(enabled = true) {
  return useSWR<{ tasks: Task[] }, Error>(enabled ? '/api/tasks' : null);
}
export function useAdminRequests(status: RequestStatus | null) {
  return useSWR<RequestList, Error>(`/api/admin/requests${status ? `?status=${status}` : ''}`, { keepPreviousData: false });
}
export function useAdminTasks() {
  return useSWR<{ tasks: Task[] }, Error>('/api/admin/tasks');
}

export const requestTypeLabel: Record<WorkRequest['type'], string> = { leave: 'Leave', late: 'Late arrival', remote: 'Work from home', other: 'Other' };
export const requestStatusLabel: Record<RequestStatus, string> = { pending: 'Pending', approved: 'Approved', declined: 'Declined' };
export const requestStatusTone: Record<RequestStatus, 'accent' | 'green' | 'red'> = { pending: 'accent', approved: 'green', declined: 'red' };
export const taskStatusLabel: Record<Task['status'], string> = { backlog: 'Backlog', in_progress: 'In progress', on_hold: 'On hold', done: 'Done' };
export const taskStatusTone: Record<Task['status'], 'neutral' | 'accent' | 'red' | 'green'> = { backlog: 'neutral', in_progress: 'accent', on_hold: 'red', done: 'green' };

/** Moves one of my tasks to a new status, updating the list instantly and rolling back on failure. */
export function useTaskStatus() {
  const { mutate } = useSWRConfig();
  return async (task: Task, status: TaskStatus) => {
    await mutate<{ tasks: Task[] }>('/api/tasks', async (current) => {
      await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      return { tasks: (current?.tasks ?? []).map((t) => (t.id === task.id ? { ...t, status } : t)) };
    }, {
      optimisticData: (current) => ({ tasks: (current?.tasks ?? []).map((t) => (t.id === task.id ? { ...t, status } : t)) }),
      rollbackOnError: true,
      revalidate: false,
    });
  };
}
