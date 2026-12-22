import { deadlineDay, shiftDayKey } from '../../utils/studioTime.js';
import { formatWorkspaceDate } from '../../utils/workspaceLocale.js';
import { nextProductionTask } from '../components/operations/nextScheduledWork.js';
import { contactNameValue } from '../components/contacts/contactDirectoryData.js';
import { getLeadId, groupTasksByClient, indexTaskClients, taskLinkId, taskProjectLabel } from './taskClientGroups.js';

const text = value => String(value ?? '').trim().replace(/\s+/g, ' ').normalize('NFD')
  .replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase();
const alphabetical = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

function projectChoices(tasks, leads, canEnquiries, canContacts) {
  const leadMap = new Map();
  function add(lead) {
    const id = taskLinkId(lead);
    if (!id) return;
    const current = leadMap.get(id) || { _id: id };
    if (typeof lead !== 'object') {
      leadMap.set(id, current);
      return;
    }
    const contact = lead.contactId;
    if (canContacts && contact) {
      const hasName = typeof contact === 'object' && contactNameValue(contact);
      if (!current.contactId || taskLinkId(current.contactId) !== taskLinkId(contact) || hasName) current.contactId = contact;
    }
    if (canEnquiries) {
      current.name = lead.name || current.name;
      current.projectName = lead.projectName || current.projectName;
      current.eventType = lead.eventType || current.eventType;
      current.contactId ||= taskLinkId(contact);
    }
    leadMap.set(id, current);
  }
  for (const task of tasks) add(task.lead);
  if (canEnquiries) for (const lead of leads) add(lead);

  const getProject = task => leadMap.get(getLeadId(task));
  const filterProjects = canEnquiries ? [...leadMap.values()].map(lead => ({
    id: lead._id, label: taskProjectLabel({ lead }, lead),
  })).sort((a, b) => alphabetical.compare(a.label, b.label)) : [];
  return { leadMap, getProject, filterProjects };
}

export function buildTaskRegister(tasks, {
  leads = [], canEnquiries = false, canContacts = false, filter = 'all', projectFilter = 'all',
  sort = 'due', query = '', today, timezone, preferences, scopeDeadlines = true,
}) {
  const { leadMap, getProject, filterProjects } = projectChoices(tasks, leads, canEnquiries, canContacts);
  const clients = indexTaskClients(tasks, getProject);
  const days = new Map(tasks.map(task => [task, deadlineDay(task.dueDate, timezone)]));
  const dayFor = task => days.get(task) ?? deadlineDay(task?.dueDate, timezone);
  const overdueFor = task => Boolean(dayFor(task) && dayFor(task) < today && task.status !== 'completed');
  const dueFor = task => {
    const day = dayFor(task);
    return { day, label: day ? formatWorkspaceDate(day, preferences, timezone) : 'No due date', overdue: overdueFor(task) };
  };
  const byDeadline = (a, b) => {
    const first = dayFor(a), second = dayFor(b);
    return first && second ? first.localeCompare(second) : Number(Boolean(second)) - Number(Boolean(first));
  };
  const pending = tasks.filter(task => task.status !== 'completed');
  const completed = tasks.filter(task => task.status === 'completed');
  const overdue = pending.filter(overdueFor);
  const end = shiftDayKey(today, 7);
  const dueSoon = pending.filter(task => dayFor(task) >= today && dayFor(task) < end);
  const search = text(query);
  const filteredTasks = tasks.filter(task => {
    if (filter === 'completed' && task.status !== 'completed') return false;
    if (filter === 'pending' && task.status === 'completed') return false;
    if (filter === 'overdue' && !overdueFor(task)) return false;
    const leadId = getLeadId(task);
    if (projectFilter === 'unassigned' ? leadId : projectFilter !== 'all' && leadId !== projectFilter) return false;
    const project = getProject(task);
    return !search || [task.title, clients.get(task._id).name, taskProjectLabel(task, project),
      task.chatAssignment && '@' + task.chatAssignment.name].some(value => text(value).includes(search));
  });
  if (sort === 'newest') {
    filteredTasks.sort((a, b) => {
      const first = Date.parse(a.createdAt), second = Date.parse(b.createdAt);
      if (!Number.isFinite(first) || !Number.isFinite(second)) return Number(Number.isFinite(second)) - Number(Number.isFinite(first));
      return second - first;
    });
  } else {
    filteredTasks.sort(byDeadline);
  }
  const nextTasks = (scopeDeadlines ? filteredTasks : pending)
    .filter(task => task._id && task.status !== 'completed' && dayFor(task)).sort(byDeadline).slice(0, 4);
  return {
    pending, completed, overdue, dueSoon, filteredTasks, nextTasks,
    completionRate: tasks.length ? Math.round(100 * completed.length / tasks.length) : 0,
    nextTask: nextProductionTask(filteredTasks, timezone), taskGroups: groupTasksByClient(filteredTasks, clients),
    dueFor, getProject, leadMap, filterProjects,
  };
}
