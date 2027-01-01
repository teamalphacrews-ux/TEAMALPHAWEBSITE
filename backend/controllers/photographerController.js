const mongoose = require('mongoose');
const Event = require('../models/Event');
const Photographer = require('../models/Photographer');
const Lead = require('../models/Lead');
const Task = require('../models/Task');
const { fail } = require('../services/studioSecurity');
const { withRecordDeletion } = require('../services/studioArchiveGate');
const { currentWorkspace } = require('../saas/tenantContext');
const { phoneDigits, optedIn } = require('../services/whatsappAssignments');

const projection = '+whatsappAssignmentPermission';
const normalized = value => String(value || '').trim().toLowerCase();

function publicProfile(row) {
    const { whatsappAssignmentPermission: permission, ...profile } = row.toObject();
    if (permission) {
        profile.whatsappAssignmentConsentAt = optedIn(row) ? permission.grantedAt : null;
        profile.whatsappAssignmentRevokedAt = permission.revokedAt || null;
    }
    return profile;
}

async function profileValues(req, current) {
    const body = req.body || {};
    const fields = ['name', 'email', 'phone', 'specialty', 'status', 'profileImage'];
    const patch = Object.fromEntries(fields.filter(key => Object.hasOwn(body, key)).map(key => [key, body[key]]));
    if (Object.values(patch).some(value => typeof value !== 'string'))
        throw fail('Use text for crew details.', 400);
    const consent = body.whatsappAssignmentConsent;
    const workspace = currentWorkspace();
    const role = req.saas?.membership?.role;
    if (consent !== undefined) {
        if (typeof consent !== 'boolean') throw fail('Choose whether assignment alerts are permitted.', 400);
        if (!workspace || req.museOperation || !(consent ? role === 'owner' : ['owner', 'admin'].includes(role)))
            throw fail('Only the studio owner can grant permission for assignment alerts.', 403);
    }
    const status = patch.status ?? current?.status ?? 'Active';
    const changed = current && (status !== 'Active' ||
        (Object.hasOwn(patch, 'phone') && phoneDigits(patch.phone) !== phoneDigits(current.phone)) ||
        ['name', 'email'].some(key => Object.hasOwn(patch, key) && normalized(current[key]) !== normalized(patch[key])));
    if (consent === true) {
        const digits = phoneDigits(patch.phone);
        if (!digits || status !== 'Active') throw fail('Use an active crew member and a phone number starting with + and the country code.', 400);
        const { blocked, keyFor } = require('../services/clientDispatch');
        if (await blocked(digits)) throw fail('This number has opted out of studio messages.', 409);
        if (changed || !optedIn(current)) {
            patch.whatsappAssignmentPermission = { grantedAt: new Date(), recordedBy: workspace.ownerAccountId, phoneKey: keyFor(digits) };
        }
    } else if ((changed || consent === false) && current?.whatsappAssignmentPermission?.grantedAt) {
        patch.whatsappAssignmentPermission = { revokedAt: new Date(), recordedBy: req.saas?.account?._id };
    }
    return patch;
}

function profileError(error, res) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    if (error.code === 11000) return res.status(409).json({ message: 'This email address is already in the roster.' });
    if (error.name === 'ValidationError') return res.status(400).json({ message: 'Check the crew member’s name, email, role and status.' });
    return res.status(500).json({ message: 'The crew profile could not be saved.' });
}

const getPhotographers = async (req, res) => {
    try {
        const photographers = await Photographer.find().select(projection).sort({ createdAt: -1 });
        res.status(200).json(photographers.map(publicProfile));
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

const createPhotographer = async (req, res) => {
    try {
        const newPhotographer = new Photographer(await profileValues(req));
        await newPhotographer.save();
        res.status(201).json(publicProfile(newPhotographer));
    } catch (error) {
        profileError(error, res);
    }
};

const deletePhotographer = async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: 'Invalid crew member id.' });
    try {
        const removed = await withRecordDeletion(() => require('../services/studioRecovery').recoverableDelete({
            Model: Photographer,
            filter: { _id: id },
            actorId: req.user.id,
            beforeDelete: async ({ row, session }) => {
                const escapedName = String(row.name || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const name = new RegExp(`^\\s*${escapedName}\\s*$`, 'i');
                const hasAssignments = await Task.exists({ assignee: row._id }).session(session)
                    || (escapedName && (await Event.exists({ teamMembers: name }).session(session)
                        || await Lead.exists({ people: name }).session(session)));
                if (hasAssignments) throw fail('This crew member still has assignments. Remove them from Calendar, projects and tasks first, or set their status to Inactive to keep the assignment history.', 409);
            }
        }));
        if (!removed) return res.status(404).json({ message: 'Crew member not found.' });
        res.status(200).json({ message: 'Crew member deleted.' });
    } catch (error) {
        res.status(error.status || 500).json({ message: error.status ? error.message : 'The crew member could not be removed.' });
    }
};

const updatePhotographer = async (req, res) => {
    const { id } = req.params;
    if (!mongoose.isObjectIdOrHexString(id)) return res.status(400).json({ message: 'Invalid crew member id.' });
    try {
        const current = await Photographer.findById(id, projection);
        if (!current) return res.status(404).json({ message: 'Crew member not found.' });
        const patch = await profileValues(req, current);
        // A concurrent phone edit or revocation must win over stale permission.
        const updated = await Photographer.findOneAndUpdate(
            { _id: id, __v: current.__v ?? null, updatedAt: current.updatedAt ?? null },
            { $set: patch, $inc: { __v: 1 } },
            { returnDocument: 'after', runValidators: true }
        ).select(projection);
        if (!updated) return res.status(409).json({ message: 'This profile changed. Refresh before saving.' });
        res.status(200).json(publicProfile(updated));
    } catch (error) {
        profileError(error, res);
    }
};

const getPhotographerWorks = async (req, res) => {
    const { name } = req.params;
    try {
        const works = await Lead.find({
            people: name
        }).sort({ eventDate: -1 }); // Sort by newest first
        res.status(200).json(works);
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

module.exports = {
    getPhotographers,
    createPhotographer,
    deletePhotographer,
    updatePhotographer,
    getPhotographerWorks
};
