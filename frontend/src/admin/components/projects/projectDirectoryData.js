import { projectLeadRecord, recordId } from '../../../utils/projectWorkspace.js';
import { validStudioDay } from '../../../utils/studioTime.js';
import { contactNameValue } from '../contacts/contactDirectoryData.js';

const alphabetical = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const stages = ['Inquiry', 'Booked', 'Completed', 'Archived'];
const searchText = value => String(value ?? '').trim().replace(/\s+/g, ' ')
  .normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu, '$1').toLowerCase();

export function projectDirectoryStatus(project) {
  const value = String(project.status || '').trim();
  return stages.find(stage => stage.toLowerCase() === value.toLowerCase()) || value || 'Inquiry';
}

// Project form dates are calendar days, also serialized by Mongo as UTC midnights.
export function projectDay(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) value = value.toISOString();
  const day = typeof value === 'string' ? value.slice(0, 10) : '';
  return validStudioDay(day) ? new Date(day + 'T00:00:00Z') : null;
}

export function projectClientName(project) {
  const contact = project.contactId;
  return contact && typeof contact === 'object' ? contactNameValue(contact) : '';
}

function projectMatches(project, search, canReadClients) {
  const fields = [project.name, project.type, project.location];
  const contact = project.contactId;
  if (canReadClients && contact && typeof contact === 'object') {
    fields.push(projectClientName(project), contact.company, contact.email);
  }
  return fields.some(value => searchText(value).includes(search));
}

function chronological(first, second, descending) {
  if (!Number.isFinite(first)) return Number(Number.isFinite(second));
  if (!Number.isFinite(second)) return -1;
  return descending ? second - first : first - second;
}

export function buildProjectDirectory(projects = [], { query = '', status = 'All', sort = 'active', pinned = [], canReadClients = false } = {}) {
  const counts = { All: 0, Inquiry: 0, Booked: 0, Completed: 0, Pinned: 0 };
  const pinIds = new Set(pinned);
  const search = searchText(query);
  const visible = [];
  for (const project of projects) {
    const stage = projectDirectoryStatus(project);
    if (stage === 'Archived') continue;
    counts.All++;
    if (stages.includes(stage)) counts[stage]++;
    const isPinned = pinIds.has(project._id);
    if (isPinned) counts.Pinned++;
    if (status === 'Pinned' ? !isPinned : status !== 'All' && stage !== status) continue;
    if (!search || projectMatches(project, search, canReadClients)) visible.push(project);
  }
  const bySchedule = (a, b) => chronological(projectDay(a.startDate)?.getTime(), projectDay(b.startDate)?.getTime());
  if (sort === 'name') {
    visible.sort((a, b) => alphabetical.compare(a.name || 'Untitled project', b.name || 'Untitled project'));
  } else if (sort === 'recent') {
    visible.sort((a, b) => chronological(Date.parse(a.createdAt), Date.parse(b.createdAt), true));
  } else if (sort === 'schedule') {
    visible.sort(bySchedule);
  } else {
    visible.sort((a, b) => {
      const pinsFirst = Number(pinIds.has(b._id)) - Number(pinIds.has(a._id));
      const completedLast = Number(projectDirectoryStatus(a) === 'Completed') - Number(projectDirectoryStatus(b) === 'Completed');
      return pinsFirst || completedLast || bySchedule(a, b);
    });
  }
  return { visible, counts };
}

export function projectTaskProgress(projects = [], tasks = []) {
  const leads = new Map();
  const counts = new Map();
  for (const task of tasks) {
    const leadId = typeof task.lead === 'object' ? recordId(task.lead?._id) : recordId(task.lead);
    if (!leadId) continue;
    if (typeof task.lead === 'object') leads.set(leadId, { ...leads.get(leadId), ...task.lead });
    else if (!leads.has(leadId)) leads.set(leadId, { _id: leadId });
    const count = counts.get(leadId) || { done: 0, total: 0 };
    count.total++;
    if (task.status === 'completed') count.done++;
    counts.set(leadId, count);
  }

  const byProject = new Map();
  for (const lead of leads.values()) {
    const projectId = recordId(lead.studioProjectId);
    if (!projectId) continue;
    if (!byProject.has(projectId)) byProject.set(projectId, []);
    byProject.get(projectId).push(lead);
  }

  const projectByLead = new Map();
  for (const project of projects) {
    const explicit = leads.get(recordId(project.leadId));
    const candidates = byProject.get(recordId(project)) || [];
    const lead = projectLeadRecord(project, explicit && !candidates.includes(explicit) ? [...candidates, explicit] : candidates);
    if (lead) {
      const leadId = recordId(lead);
      // Two projects can claim the same legacy enquiry without a reverse link.
      projectByLead.set(leadId, projectByLead.has(leadId) ? null : project._id);
    }
  }
  const progress = new Map();
  for (const [leadId, projectId] of projectByLead) {
    if (projectId) progress.set(projectId, counts.get(leadId));
  }
  return progress;
}
