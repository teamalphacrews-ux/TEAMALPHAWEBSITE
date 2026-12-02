export function applyProductionTaskUpdate(tasks, response) {
  const { deliveryTasks = [], ...saved } = response;
  const previous = tasks.find(task => task._id === saved._id);
  const updated = tasks.map(task => task._id === saved._id
    ? { ...task, ...saved, lead: task.lead || saved.lead }
    : task);
  if (!deliveryTasks.length) return updated;

  const ids = new Set(updated.map(task => task._id));
  const created = deliveryTasks
    .filter(task => !ids.has(task._id))
    .map(task => ({ ...task, lead: previous?.lead || task.lead }));
  return [...created, ...updated];
}
