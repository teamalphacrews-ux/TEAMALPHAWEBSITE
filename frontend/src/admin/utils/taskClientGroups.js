import { contactNameValue } from '../components/contacts/contactDirectoryData.js';

export function taskLinkId(value) {
  const id = typeof value === 'object' ? value?._id || value?.id : value;
  return id ? String(id) : '';
}

export function getLeadId(task) {
  return taskLinkId(task.lead);
}

export function taskProjectLabel(task, lead) {
  return lead?.projectName?.trim() || lead?.name?.trim() || (getLeadId(task) ? 'Linked project' : 'Studio task');
}

export function indexTaskClients(tasks, getProject) {
  const clientsByKey = new Map();
  const clientsByTask = new Map();
  const unlinked = { key: 'unlinked', name: 'Unlinked tasks' };
  for (const task of tasks) {
    const leadId = getLeadId(task);
    const lead = getProject(task);
    const contact = lead?.contactId;
    const contactId = taskLinkId(contact);
    const key = contactId ? 'contact-' + contactId : leadId ? 'lead-' + leadId : null;
    if (!key) {
      clientsByTask.set(task._id, unlinked);
      continue;
    }

    let client = clientsByKey.get(key);
    if (!client) {
      client = { key, name: '', contactName: '' };
      clientsByKey.set(key, client);
    }
    if (typeof contact === 'object' && contact) client.contactName ||= contactNameValue(contact);
    client.name ||= lead?.name?.trim() || '';
    clientsByTask.set(task._id, client);
  }
  for (const client of clientsByKey.values()) client.name = client.contactName || client.name || 'Linked client';
  return clientsByTask;
}

export function groupTasksByClient(tasks, clientsByTask) {
  const groups = new Map();
  for (const task of tasks) {
    const { key, name } = clientsByTask.get(task._id);
    if (!groups.has(key)) groups.set(key, { key, name, tasks: [] });
    groups.get(key).tasks.push(task);
  }
  const unlinked = groups.get('unlinked');
  groups.delete('unlinked');
  return unlinked ? [...groups.values(), unlinked] : [...groups.values()];
}
