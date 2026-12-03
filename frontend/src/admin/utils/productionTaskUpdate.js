function mergeLinkedRecord(previous, updated) {
  return typeof updated === 'string' && previous?._id === updated ? previous : updated;
}

export function applyProductionTaskUpdate(tasks, response) {
  const { deliveryTasks = [], ...saved } = response;
  const previous = tasks.find(task => task._id === saved._id);
  const updated = tasks.map(task => {
    if (task !== previous) return task;
    const merged = { ...task, ...saved };
    if ('lead' in saved) merged.lead = mergeLinkedRecord(task.lead, saved.lead);
    if ('assignee' in saved) merged.assignee = mergeLinkedRecord(task.assignee, saved.assignee);
    return merged;
  });
  if (!deliveryTasks.length) return updated;

  const ids = new Set(updated.map(task => task._id));
  const created = [];
  for (const task of deliveryTasks) {
    if (!ids.has(task._id)) {
      ids.add(task._id);
      created.push({ ...task, lead: mergeLinkedRecord(previous?.lead, task.lead) });
    }
  }
  return [...created, ...updated];
}
