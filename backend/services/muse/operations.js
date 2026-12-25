'use strict';

const { validDay, dateStart } = require('../../utils/calendarDateRange');
const { DEFAULT_STUDIO_TIMEZONE } = require('../../utils/studioDay');
const { productionStages, deliveryTypes } = require('../../utils/productionTask');

const {
  object, text, nonblank, choice, id, email, day, paging, pageSize, listOutput,
  error, checkedId, ref, clean, fields, array, page,
} = require('./fields');

const clearableDay = { ...text(10), pattern: '^(?:\\d{4}-\\d{2}-\\d{2})?$' };
const names = value => array(value).slice(0, 40).filter(item => typeof item === 'string').map(item => clean(item, 120));

// The outer validator enforces the tool schema. Also select fields here so
// control data (e.g. requestId) never reaches a native model or mass assignment.
function changes(input, allowed) {
  const body = {};
  for (const [key, spec] of Object.entries(allowed)) {
    if (!Object.hasOwn(input, key)) continue;
    let value = input[key];
    if (spec === id) value = checkedId(value);
    if (spec === clearableDay) {
      if (value === '') value = null;
      else if (!validDay(value)) throw error('Choose a valid calendar date.');
    }
    body[key] = typeof value === 'string' ? value.trim() : value;
  }
  // An empty native task PATCH would toggle completion.
  if (!Object.keys(body).length) throw error('Supply at least one field to change.');
  return body;
}
const create = (path, fields, transform = body => body) => (input, creationKey) => ({
  method: 'POST', path, body: { ...transform(changes(input, fields)), creationKey },
});
const update = (path, key, fields, transform = body => body) => input => ({
  method: 'PATCH', path: path + '/' + checkedId(input[key]), body: transform(changes(input, fields)),
});
const read = path => () => ({ method: 'GET', path });

function inRange(from, through) {
  if ((from && !validDay(from)) || (through && !validDay(through)) || (from && through && from > through))
    throw error('Choose a valid date range.');
  return value => {
    if (!from && !through) return true;
    const date = typeof value === 'string' && value.slice(0, 10);
    return Boolean(date && (!from || date >= from) && (!through || date <= through));
  };
}
const byId = (expected, actual) => !expected || checkedId(expected) === actual;
const byStatus = (expected, actual) => !expected || expected === actual;

const activeStages = ['New', 'Follow-up', 'Meeting', 'Negotiation'];
const leadStages = [...activeStages, 'Converted', 'Archived'];
const leadFields = {
  name: nonblank(200), email, phone: text(60), status: choice(...activeStages),
  eventType: text(100), eventDate: clearableDay, eventTime: text(60), eventLocation: text(500),
  followUpDate: clearableDay, remarks: text(5000), notes: text(5000),
};
const leadEdits = { ...leadFields, status: choice(...leadStages) };
const contactFields = {
  firstName: nonblank(100), lastName: text(100), email, phone: text(60), contactType: choice('Client', 'Lead', 'Other'),
  company: text(200), addressLine1: text(250), addressLine2: text(250), city: text(100), state: text(100),
  country: text(100), postalCode: text(30), note: text(5000),
};
const projectFields = {
  name: nonblank(200), type: nonblank(100), status: choice('Inquiry', 'Booked', 'Completed'),
  startDate: clearableDay, endDate: clearableDay, location: text(500), description: text(5000),
};
const newProject = { ...projectFields, contactId: id };
const taskFields = {
  title: nonblank(200), assigneeId: id, dueDate: clearableDay, deliveryType: choice(...deliveryTypes),
};
const newTask = { ...taskFields, leadId: id };
const taskEdits = { ...taskFields, status: choice('pending', 'completed'), productionStage: choice(...productionStages) };
function taskBody({ leadId, assigneeId, ...body }) {
  if (body.status && body.productionStage) throw error('Choose either status or productionStage.');
  if (leadId) body.lead = leadId;
  if (assigneeId) body.assignee = assigneeId;
  return body;
}
function task(row) {
  return {
    id: ref(row), ...fields(row, 'title status dueDate deliveryType productionStage clientVisible'),
    leadId: ref(row.lead), assigneeId: ref(row.assignee), assigneeName: fields(row.assignee, 'name').name,
  };
}
function leadSummary(row) {
  return {
    id: ref(row), ...fields(row, 'name email phone status eventType eventDate eventTime eventLocation followUpDate projectName quotationNumber quotationStatus'),
    contactId: ref(row.contactId), projectId: ref(row.studioProjectId), quoteId: ref(row.quotationId),
  };
}
function lead(row) {
  return {
    ...leadSummary(row), ...fields(row, 'remarks notes createdAt updatedAt', 5000),
    crew: names(row.people), tasks: array(row.tasks).slice(0, pageSize).filter(Boolean).map(task),
  };
}
function contactSummary(row) {
  return { id: ref(row), ...fields(row, 'firstName lastName email phone company contactType city') };
}
function contact(row) {
  return { ...contactSummary(row), ...fields(row, 'addressLine1 addressLine2 state postalCode country note archived', 5000) };
}
function project(row) {
  return {
    id: ref(row), ...fields(row, 'name status type startDate endDate location'),
    contactId: ref(row.contactId), leadId: ref(row.leadId),
  };
}
function projectDetails(row) {
  return {
    ...project(row), ...fields(row, 'description', 5000),
    additionalClientIds: array(row.additionalClients).slice(0, 30).map(ref).filter(Boolean),
    notes: array(row.notes).slice(-5).map(note => fields(note, 'body createdAt', 5000)),
  };
}
const crew = row => ({ id: ref(row), ...fields(row, 'name specialty status unresolved') });
function event(row) {
  return {
    id: ref(row), ...fields(row, 'title start end allDay startDate endDateExclusive dateTimezone type location'),
    leadId: ref(row.lead), projectId: ref(row.studioProjectId), contactId: ref(row.contactId),
    teamMembers: names(row.teamMembers),
  };
}

const leads = '/api/leads';
const contacts = '/api/contacts';
const projects = '/api/studio-projects';
const tasks = '/api/tasks';

module.exports = [
  {
    name: 'list_leads', access: 'read',
    summary: 'Search enquiries by client, phone, email, event, venue, project or quote. Active excludes Converted and Archived. Date filters are inclusive YYYY-MM-DD.',
    input: object({
      ...paging, status: choice('Active', ...leadStages), followUpFrom: day, followUpThrough: day,
      eventFrom: day, eventThrough: day, contactId: id, projectId: id,
    }),
    route: read(leads),
    project(rows, input = {}) {
      const followUp = inRange(input.followUpFrom, input.followUpThrough);
      const eventDay = inRange(input.eventFrom, input.eventThrough);
      return page(rows, input, leadSummary, 'name email phone eventType eventLocation projectName quotationNumber', item =>
        (input.status === 'Active' ? activeStages.includes(item.status) : byStatus(input.status, item.status))
        && byId(input.contactId, item.contactId) && byId(input.projectId, item.projectId)
        && followUp(item.followUpDate) && eventDay(item.eventDate));
    },
    output: 'Lead IDs, clients, stages, follow-ups, events and linked record IDs. ' + listOutput,
  },
  {
    name: 'get_lead', access: 'read',
    summary: 'Review one enquiry by leadId before changing it or preparing its project.',
    input: object({ leadId: id }, ['leadId']),
    // There is no native GET /leads/:id. Match the exact ID before applying any list limits.
    route(input) {
      checkedId(input.leadId);
      return { method: 'GET', path: leads };
    },
    project(rows, input) {
      const target = checkedId(input.leadId);
      const row = array(rows).find(item => ref(item) === target);
      if (!row) throw error('Lead not found.', 404);
      return lead(row);
    },
    output: 'Lead, client, stage, dates, remarks, notes, crew, up to 25 tasks and linked IDs.',
  },
  {
    name: 'create_lead', access: 'write',
    summary: 'Create an enquiry with a real client name and email. Check for duplicates first. Use YYYY-MM-DD dates. New is the default stage.',
    input: object(leadFields, ['name', 'email']),
    route: create(leads, leadFields), project: lead,
    output: 'Saved enquiry including its id, stage, client, event and follow-up.',
  },
  {
    name: 'update_lead', access: 'write',
    summary: 'Edit supplied fields only. Use YYYY-MM-DD or an empty string to clear dates. Identity changes sync to linked contacts. Converted books and starts default production. Archived also archives a linked project.',
    input: object({ leadId: id, ...leadEdits }, ['leadId']),
    route: update(leads, 'leadId', leadEdits), project: lead,
    output: 'Updated enquiry with its current stage, dates, notes and links to records.',
  },
  {
    name: 'convert_lead_to_project', access: 'write',
    summary: 'Create or reuse the contact and project for an existing enquiry. To confirm a booking, separately set its lead status to Converted with update_lead.',
    input: object({ leadId: id }, ['leadId']),
    route: input => ({ method: 'POST', path: leads + '/' + checkedId(input.leadId) + '/project', body: {} }),
    project: data => ({ projectId: ref(data.project), lead: leadSummary(data.lead), project: project(data.project) }),
    output: 'Linked lead and project with their current statuses and contact ID.',
  },
  {
    name: 'list_contacts', access: 'read',
    summary: 'Find active contacts by name, company, email, phone, city or contact type.',
    input: object({ ...paging, contactType: contactFields.contactType }),
    route: read(contacts),
    project: (rows, input = {}) => page(rows, input, contactSummary, 'firstName lastName company email phone city',
      item => !input.contactType || item.contactType === input.contactType),
    output: 'Contact IDs, names, email, phone, type, company and city. ' + listOutput,
  },
  {
    name: 'get_contact', access: 'read',
    summary: 'Look up a studio contact and their linked projects.',
    input: object({ contactId: id }, ['contactId']),
    route: input => ({ method: 'GET', path: contacts + '/' + checkedId(input.contactId) }),
    project: data => ({ ...contact(data.contact), projects: array(data.projects).slice(0, pageSize).map(project) }),
    output: 'Contact details, address, note and up to 25 linked projects.',
  },
  {
    name: 'create_contact', access: 'write',
    summary: 'Create a studio contact. Check for an existing contact first. This does not create a portal login.',
    input: object(contactFields, ['firstName', 'email']),
    route: create(contacts, contactFields), project: contact,
    output: 'Created contact including its id and details.',
  },
  {
    name: 'update_contact', access: 'write',
    summary: 'Update only supplied contact fields. Changing contact identity also updates linked enquiries.',
    input: object({ contactId: id, ...contactFields }, ['contactId']),
    route: update(contacts, 'contactId', contactFields), project: contact,
    output: 'Updated contact including its id and details.',
  },
  {
    name: 'list_projects', access: 'read',
    summary: 'Find non-archived projects by name, type, location, status or primary contact.',
    input: object({ ...paging, status: projectFields.status, contactId: id }),
    route: read(projects),
    project: (rows, input = {}) => page(rows, input, project, 'name type location',
      item => byStatus(input.status, item.status) && byId(input.contactId, item.contactId)),
    output: 'Project IDs, names, client and lead IDs, dates, locations and stages. ' + listOutput,
  },
  {
    name: 'get_project', access: 'read',
    summary: 'Review the project brief, recent notes, linked lead, assigned crew, tasks and scheduled sessions.',
    input: object({ projectId: id }, ['projectId']),
    route: input => ({ method: 'GET', path: projects + '/' + checkedId(input.projectId) }),
    project: data => ({
      ...projectDetails(data.project),
      crew: array(data.production?.crew).slice(0, pageSize).map(crew),
      tasks: array(data.production?.tasks).slice(0, pageSize).map(task),
      sessions: array(data.sessions).slice(0, pageSize).map(event),
      ...fields(data.production, 'warning'),
    }),
    output: 'Project details, last five notes and up to 25 crew, tasks and sessions each.',
  },
  {
    name: 'create_project', access: 'write',
    summary: 'Create a project and new enquiry for an existing contact. For an existing enquiry use convert_lead_to_project. Use YYYY-MM-DD dates. Booked starts default production.',
    input: object(newProject, ['name', 'contactId']),
    route: create(projects, newProject), project: projectDetails,
    output: 'Saved project, linked contact and lead IDs, status and dates.',
  },
  {
    name: 'update_project', access: 'write',
    summary: 'Edit the project brief, location, dates or status. Use YYYY-MM-DD or an empty string to clear dates. Booking can start production and completion can create delivery tasks.',
    input: object({ projectId: id, ...projectFields }, ['projectId']),
    route: update(projects, 'projectId', projectFields), project: projectDetails,
    output: 'Updated project, linked contact and lead IDs, status and dates.',
  },
  {
    name: 'add_project_note', access: 'write',
    summary: 'Append an internal note to one project.',
    input: object({ projectId: id, note: nonblank(5000) }, ['projectId', 'note']),
    route: input => ({ method: 'POST', path: projects + '/' + checkedId(input.projectId) + '/notes', body: { body: input.note } }),
    project: row => ({ projectId: ref(row), note: fields(array(row.notes).at(-1), 'body createdAt', 5000) }),
    output: 'Project ID and newest note with timestamp.',
  },
  {
    name: 'assign_project_crew', access: 'write',
    summary: 'Assign one active crew member from list_crew to a project. Calendar availability is separate.',
    input: object({ projectId: id, assigneeId: id }, ['projectId', 'assigneeId']),
    route: input => ({
      method: 'PATCH', path: projects + '/' + checkedId(input.projectId) + '/crew',
      body: { action: 'assign', photographerId: checkedId(input.assigneeId) },
    }),
    project: (data, input = {}) => ({
      success: data.success === true, projectId: ref(input.projectId), assigneeId: ref(input.assigneeId),
    }),
    output: 'Assignment success flag, project and crew IDs.',
  },
  {
    name: 'list_tasks', access: 'read',
    summary: 'Search production tasks by title, status, crew ID or lead ID. Due date filters are inclusive YYYY-MM-DD.',
    input: object({ ...paging, status: taskEdits.status, leadId: id, assigneeId: id, dueFrom: day, dueThrough: day }),
    route: read(tasks),
    project(rows, input = {}) {
      const due = inRange(input.dueFrom, input.dueThrough);
      return page(rows, input, task, 'title', item => byStatus(input.status, item.status) && due(item.dueDate)
        && byId(input.assigneeId, item.assigneeId) && byId(input.leadId, item.leadId));
    },
    output: 'Task IDs, titles, stages, visibility, due dates, lead and crew IDs. ' + listOutput,
  },
  {
    name: 'create_task', access: 'write',
    summary: 'Create an internal production task. Optionally use a leadId from the enquiry or project, an active assigneeId from list_crew and a YYYY-MM-DD due date.',
    input: object(newTask, ['title']),
    route: create(tasks, newTask, taskBody), project: task,
    output: 'Saved task including its id, status, due date and linked IDs.',
  },
  {
    name: 'update_task', access: 'write',
    summary: 'Edit or assign a task. Set only one of status and productionStage. Progress on client-visible tasks may be seen by clients. Use YYYY-MM-DD or an empty string to clear dueDate.',
    input: object({ taskId: id, ...taskEdits }, ['taskId']),
    route: update(tasks, 'taskId', taskEdits, taskBody), project: task,
    output: 'Updated task, production stage, status, due date and crew ID.',
  },
  {
    name: 'list_crew', access: 'read',
    summary: 'Find production crew by name, specialty or status. Use an active member’s id as assigneeId.',
    input: object({ ...paging, status: choice('Active', 'Inactive') }),
    route: read('/api/photographers'),
    project: (rows, input = {}) => page(rows, input, crew, 'name specialty', item => byStatus(input.status, item.status)),
    output: 'Crew IDs, names, specialties and statuses. ' + listOutput,
  },
  {
    name: 'list_calendar_events', access: 'read',
    summary: 'Find events overlapping a date range from an inclusive start until an exclusive end (YYYY-MM-DD). Timezone defaults to Asia/Kolkata. Search titles, locations and crew.',
    input: object({ ...paging, from: day, until: day, timezone: nonblank(80), projectId: id, leadId: id }),
    route: read('/api/calendar'),
    project(rows, input = {}) {
      const timezone = input.timezone || DEFAULT_STUDIO_TIMEZONE;
      let start, end;
      try {
        start = input.from ? +dateStart(input.from, timezone) : -Infinity;
        end = input.until ? +dateStart(input.until, timezone) : Infinity;
      } catch {
        throw error('Choose valid calendar dates and a timezone.');
      }
      if (start >= end) throw error('The calendar end must be after the start.');
      return page(rows, input, event, 'title location teamMembers', item =>
        Date.parse(item.start) < end && Date.parse(item.end) > start
        && byId(input.projectId, item.projectId) && byId(input.leadId, item.leadId));
    },
    output: 'Scheduled times, all-day boundaries, locations, crew and linked IDs. ' + listOutput,
  },
  {
    name: 'get_finance_overview', access: 'read',
    summary: 'Read one annual INR report. Defaults to invoices for the current year. The sources can overlap. Use ledger for cash profit.',
    input: object({ source: choice('invoices', 'bookings', 'ledger'), year: { type: 'integer', minimum: 1000, maximum: 9998 } }),
    route: input => ({
      method: 'GET', path: '/api/finance/overview',
      query: { ...(input.source && { source: input.source }), ...(input.year && { year: String(input.year) }) },
    }),
    project: data => fields(data, 'source dateBasis timezone year annualSales annualProfit expenses pendingRevenue'),
    output: 'Source, date basis, timezone, year, sales, profit (ledger only), expenses and pending revenue.',
  },
];
