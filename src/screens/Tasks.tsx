'use client';

import PageHeader from '../components/PageHeader';
import TaskCards from '../components/TaskCards';
import { previewTasks } from '../reference-data';
import { useMyTasks, useTaskStatus } from '../work-data';

export default function Tasks({ preview = false }: { preview?: boolean }) {
  const { data, error, mutate } = useMyTasks(!preview);
  const setStatus = useTaskStatus();
  const tasks = preview ? previewTasks : data?.tasks;
  return <><PageHeader title="My tasks" />
    {preview && <p className="page-intro">Sample tasks · preview only.</p>}
    <TaskCards tasks={tasks} error={error} onRetry={() => void mutate()} onStatus={preview ? undefined : setStatus} skeletons={4} />
  </>;
}
