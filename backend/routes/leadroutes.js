const express = require('express');
const Lead = require('../models/Lead');
const Task = require('../models/Task');
const { manualCreation } = require('../utils/manualCreation');
const { createProductionTask } = require('../utils/productionTask');
const Photographer = require('../models/Photographer');
const User = require('../models/User');
const bcrypt = require('bcryptjs');
const Notification = require('../models/Notification');
const auth = require('../middleware/auth');
const requireAdmin = require('../middleware/requireAdmin');
const { createLeadHandler } = require('../utils/createLead');
const pipeline = require('../services/enquiryPipeline');
const { identifier } = require('../utils/contactRecords');
const { recoverableDelete } = require('../services/studioRecovery');
const { withRecordDeletion } = require('../services/studioArchiveGate');

const router = express.Router();

router.use(auth, requireAdmin);

// Webhook receipts and database operators cannot be set through CRM mass assignment.
const editableLeadFields = new Set(['name', 'email', 'phone', 'status', 'remarks', 'eventType',
    'eventDate', 'eventTime', 'eventLocation', 'followUpDate', 'notes', 'tasks', 'people',
    'paymentStatus', 'totalAmount', 'depositAmount', 'galleryTag', 'cloudLink', 'cloudPassword']);
const allowedLeadFields = data => Object.fromEntries(Object.entries(data).filter(([key]) => editableLeadFields.has(key)));

router.get('/sales-owners', async (req, res) => {
    if (!req.saas || !['owner','admin'].includes(req.saas.membership.role) || req.museOperation)
        return res.status(403).json({ error: 'Studio manager access required.' });
    try {
        res.set('Cache-Control', 'no-store');
        res.json(await require('../services/enquiryAssignment').eligibleMembers());
    } catch { res.status(503).json({ error: 'Could not load sales owners.' }); }
});

router.patch('/:id/sales-owner', async (req, res) => {
    if (!req.saas || !['owner','admin'].includes(req.saas.membership.role) || req.museOperation ||
        !require('../saas/entitlements').hasFeature(req.saas.workspace,'team'))
        return res.status(403).json({ error: 'Sales assignment is unavailable.' });
    const { ownerId, previous } = req.body || {};
    const valid = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
    if (!valid(req.params.id) || ![ownerId, previous].every(v => v === null || valid(v)))
        return res.status(400).json({ error: 'Choose a current team member.' });
    try {
        if (ownerId && !(await require('../services/enquiryAssignment').eligibleMembers()).some(m => m.id === ownerId))
            return res.status(409).json({ error: 'That person cannot manage enquiries.' });
        const result = await Lead.updateOne({ _id:req.params.id, salesOwner:previous, status:{ $nin:['Archived','Converted'] } },
            { $set:{ salesOwner:ownerId } });
        if (!result.matchedCount) return res.status(409).json({ error: 'The enquiry changed. Refresh to check its owner.' });
        res.json({ salesOwner:ownerId });
    } catch { res.status(503).json({ error: 'Could not confirm the assignment. Refresh and check.' }); }
});

router.get('/', async (req, res) => {
    try {
        const leads = await Lead.find().populate('tasks').sort({ createdAt: -1 });
        res.json(leads);
    } catch { res.status(503).json({ error: 'Enquiries are unavailable. Please retry.' }); }
});

router.post('/', createLeadHandler({ Lead, User, Notification, bcrypt, allowedLeadFields }));

// Existing admin/workspace permissions above also apply to this mutation.
router.post('/:id/project', async (req, res) => {
    try {
        const id = identifier(req.params.id, 'Enquiry');
        res.json(await require('../services/enquiryProject').projectForEnquiry(id));
    } catch (error) {
        if (require('../saas/recordLimits').sendLimit(res, error)) return;
        res.status(error.status || 503).json({ error: error.status ? error.message : 'The enquiry project could not be prepared. Please retry.' });
    }
});

// Task specific management
router.post('/:id/tasks', async (req, res) => {
    try {
        const { record } = await manualCreation(req, Task, session => createProductionTask({ ...req.body, lead: req.params.id }, session));
        res.json(record);
    } catch (error) { res.status(error.status || 503).json({ error: error.status ? error.message : 'The production task could not be saved.' }); }
});

// PATCH Lead
router.patch('/:id', async (req, res) => {
    try {
        const { status } = req.body;
        const oldLead = await Lead.findById(req.params.id);
        if (!oldLead) return res.status(404).json({ error: "Lead not found" });

        const converting = status === 'Converted' && oldLead.status !== 'Converted';
        const save = async session => {
            const lead = await Lead.findOneAndUpdate(
                { _id: req.params.id, ...(status ? { status: oldLead.status } : {}) },
                { $set: allowedLeadFields(req.body) }, { new: true, runValidators: true, session },
            );
            if (!lead) throw Object.assign(new Error('Enquiry changed.'), { status: 409 });
            if (converting) await require('../services/productionTemplates').applyDefaultProduction(lead._id, session);
            return lead;
        };
        const updatedLead = converting ? await Lead.db.transaction(save) : await save();
        await pipeline.syncFromEnquiry(updatedLead, req.body);

        // An integration may update an enquiry, never link a login or change gallery credentials.
        if (updatedLead && !req.museOperation) {
            await User.findOneAndUpdate(
                { $or: [{ leadId: updatedLead._id }, { email: updatedLead.email }] },
                {
                    galleryTag: updatedLead.galleryTag,
                    cloudLink: updatedLead.cloudLink,
                    cloudPassword: updatedLead.cloudPassword,
                    leadId: updatedLead._id
                }
            );
        }

        if (status && oldLead.status !== status) {
            console.log(`[LEAD_STATUS_CHANGE] Lead ID: ${req.params.id}, Old Status: ${oldLead.status}, New Status: ${status}`);
            await Notification.create({
                title: "Lead Status Updated",
                description: `${updatedLead.name}'s status was changed from ${oldLead.status} to ${status}.`,
                type: "Lead"
            });
        }

        res.json(await Lead.findById(req.params.id).populate('tasks'));
    } catch (err) {
        // Database errors can contain document values, including private notes
        // and delivery passwords. Keep both diagnostics and responses value-free.
        const invalid = ['ValidationError', 'CastError'].includes(err.name);
        const conflict = err.status === 409;
        const code = invalid ? 'ENQUIRY_UPDATE_INVALID' : conflict ? 'ENQUIRY_UPDATE_CONFLICT' : 'ENQUIRY_UPDATE_FAILED';
        console.error('[LEAD_PATCH_ERROR]', { code });
        res.status(invalid ? 400 : conflict ? 409 : 503).json({
            code,
            error: invalid ? 'Check the enquiry details and try again.' : conflict
                ? 'The enquiry connection changed. Refresh and review its linked records.'
                : 'The enquiry update could not be confirmed. Refresh before trying again.',
        });
    }
});

// POST Remind Photographer
router.post('/:id/remind/:photographerName', async (req, res) => {
    try {
        const lead = await Lead.findById(req.params.id);
        const photographer = await Photographer.findOne({ name: req.params.photographerName });

        if (!lead || !photographer) {
            return res.status(404).json({ message: "Lead or Photographer not found" });
        }

        res.status(503).json({ code: 'CREW_REMINDER_UNAVAILABLE', error: 'Crew reminders are not available from this action. No reminder was sent.' });
    } catch {
        res.status(503).json({ code: 'CREW_REMINDER_UNAVAILABLE', error: 'The reminder could not be prepared. No reminder was sent.' });
    }
});

async function assertEnquiryUnlinked({ row, session }) {
    const id = row._id;
    const related = [
        [require('../models/StudioProject'), { leadId: id }],
        [require('../models/Quotation'), { lead: id }],
        [require('../models/Invoice'), { leadId: id }],
        [require('../models/Event'), { lead: id }],
        [Task, { lead: id }],
        [require('../models/AssetRecord'), { lead: id }],
        [require('../models/WhatsAppConversation'), { leadId: id }],
        [User, { role: 'client', leadId: id }],
    ];
    const blocked = () => Object.assign(new Error('This enquiry has linked records. Set its status to Archived to keep them connected.'), { status: 409 });
    if (row.studioProjectId || row.quotationId || row.cloudLink || row.galleryTag || row.cloudPassword || Number(row.depositAmount) > 0 || ['Deposit Paid', 'Paid'].includes(row.paymentStatus)) throw blocked();
    for (const [Model, filter] of related) {
        if (await Model.exists(filter).session(session)) throw blocked();
    }
}

// DELETE Lead
router.delete('/:id', async (req, res) => {
    try {
        const id = identifier(req.params.id, 'Enquiry');
        await require('../services/studioSecurity').assertPermission(req.user.id, 'deletion');
        const result = await withRecordDeletion(async () => {
            const lead = await Lead.findById(id);
            if (!lead) return null;
            if (lead.studioProjectId) {
                const archived = await Lead.findByIdAndUpdate(lead._id, { $set: { status: 'Archived' } }, { new: true });
                await pipeline.syncFromEnquiry(archived, { status: 'Archived' });
                return { archived: true };
            }
            const removed = await recoverableDelete({ Model: Lead, filter: { _id: id }, actorId: req.user.id, beforeDelete: assertEnquiryUnlinked });
            return removed && { message: 'Enquiry moved to the Recovery bin.' };
        });
        if (!result) return res.status(404).json({ error: 'Enquiry not found' });
        res.json(result);
    } catch (err) {
        res.status(err.status || 500).json({ error: err.status ? err.message : 'The enquiry could not be removed.' });
    }
});

module.exports = router;
