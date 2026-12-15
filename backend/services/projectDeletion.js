const Project = require('../models/StudioProject');
const Lead = require('../models/Lead');
const Contact = require('../models/StudioContact');
const Quotation = require('../models/Quotation');
const Invoice = require('../models/Invoice');
const Finance = require('../models/Finance');
const Event = require('../models/Event');
const Document = require('../models/ContactDocument');
const Task = require('../models/Task');
const Asset = require('../models/AssetRecord');
const { recoverableDelete } = require('./studioRecovery');

const conflict = message => Object.assign(new Error(message), { status: 409 });
const sameId = (a, b) => String(a) === String(b);

async function detachUnusedProject({ row, session }) {
  const studioProjectId = row._id;
  const lead = await Lead.findOne({ studioProjectId }).session(session).lean();
  const supportedLink = lead && row.leadId && sameId(lead._id, row.leadId) && sameId(lead.contactId, row.contactId);
  if ((lead || row.leadId) && !supportedLink)
    throw conflict('Review this project’s enquiry connection before deleting it. You can archive the project instead.');

  const directLink = { studioProjectId };
  const withEnquiry = field => lead ? { $or: [directLink, { [field]: lead._id }] } : directLink;
  const checks = [
    [Quotation, withEnquiry('lead'), 'a linked quote'],
    [Invoice, withEnquiry('leadId'), 'a linked invoice'],
    [Finance, directLink, 'a financial record'],
    [Event, withEnquiry('lead'), 'a calendar event'],
    [Document, directLink, 'a client document'],
  ];
  if (lead) checks.push([Task, { lead: lead._id }, 'a production task'], [Asset, { lead: lead._id }, 'a production asset']);

  const linked = reason => conflict(`This project has ${reason}. Archive it to keep its history.`);
  if (lead) {
    if (lead.quotationId || lead.quotationStatus || lead.quotationNumber) throw linked('a quote on its enquiry');
    if (lead.totalAmount || lead.depositAmount || (lead.paymentStatus && lead.paymentStatus !== 'Unpaid'))
      throw linked('a booking amount or payment record');
    if (lead.people?.length) throw linked('assigned crew');
    if (lead.tasks?.length) throw linked('production tasks');
    if (lead.galleryTag || lead.cloudLink || lead.cloudPassword) throw linked('a gallery or delivery link');
  }

  for (const [Model, filter, reason] of checks) {
    if (await Model.exists(filter).session(session)) throw linked(reason);
  }

  if (lead) {
    // Keep the enquiry available independently of the unused project.
    const result = await Lead.updateOne(
      { _id: lead._id, studioProjectId, contactId: row.contactId },
      { $unset: { studioProjectId: '' } },
      { session },
    );
    if (result.matchedCount !== 1) throw conflict('The project connection changed. Refresh and try again.');
  }
}

async function deleteProject({ projectId, actorId }) {
  return recoverableDelete({
    Model: Project,
    filter: { _id: projectId },
    actorId,
    beforeDelete: detachUnusedProject,
  });
}

async function restoreProjectEnquiry(project, session) {
  const clientIds = [...new Set([project.contactId, ...(project.additionalClients || [])])];
  const clients = await Contact.countDocuments({ _id: { $in: clientIds } }).session(session);
  if (clients !== clientIds.length)
    throw conflict('Restore this project’s client contacts before restoring the project.');

  if (!project.leadId) return;
  const unavailable = () => conflict('This project’s enquiry is no longer available for this project. Review the enquiry before restoring it.');
  const result = await Lead.updateOne(
    { _id: project.leadId, contactId: project.contactId, $or: [{ studioProjectId: null }, { studioProjectId: project._id }] },
    { $set: { studioProjectId: project._id } },
    { session },
  ).catch(error => {
    if (error.code === 11000) throw unavailable();
    throw error;
  });
  if (result.matchedCount !== 1) throw unavailable();
}

module.exports = { deleteProject, detachUnusedProject, restoreProjectEnquiry };
