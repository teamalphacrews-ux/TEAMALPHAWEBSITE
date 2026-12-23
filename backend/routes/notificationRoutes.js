const express = require('express');
const { Types } = require('mongoose');
const Notification = require('../models/Notification');
const auth = require('../middleware/auth');
const requireAdmin = require('../middleware/requireAdmin');
const { assertFeature } = require('../saas/entitlements');

const router = express.Router();

router.use(auth, requireAdmin);

function notificationForMember(row, req) {
    if (!req.saas) return row;
    const value = row.toObject();
    value.isRead = row.readBy?.some(id => String(id) === String(req.user.id)) || false;
    delete value.readBy;
    delete value.hiddenBy;
    delete value.eventKey;
    return value;
}

async function listNotifications(req, res, limit) {
    try {
        // The bell polls frequently. Resolve read state in MongoDB and keep
        // other members' IDs and delivery keys out of the result entirely.
        const feed = req.saas ? Notification.find({ hiddenBy: { $ne: req.user.id } }, {
            title: 1, description: 1, link: 1, __v: 1,
            type: { $ifNull: ['$type', 'System'] }, createdAt: { $ifNull: ['$createdAt', '$$NOW'] },
            isRead: { $in: [new Types.ObjectId(req.user.id), { $ifNull: ['$readBy', []] }] },
        }).lean() : Notification.find({});
        res.json(await feed.sort({ createdAt: -1 }).limit(limit));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
}

// Keep the bell feed available to every plan. Clients cannot raise its limit.
router.get('/', (req, res) => listNotifications(req, res, 20));

router.get('/history', (req, res) => {
    if (!req.saas?.workspace) return res.status(404).json({ msg: 'History requires a studio workspace.' });
    try {
        assertFeature(req.saas.workspace, 'activityHistory');
    } catch (error) {
        return res.status(error.status).json({ msg: error.message, code: error.code, feature: error.feature, requiredPlan: error.requiredPlan });
    }
    return listNotifications(req, res, 100);
});

router.patch('/:id/read', async (req, res) => {
    try {
        const notif = await Notification.findByIdAndUpdate(req.params.id, req.saas ? { $addToSet: { readBy: req.user.id } } : { isRead: true }, { new: true });
        if (!notif) return res.status(404).json({ error: 'Notification not found.' });
        res.json(notificationForMember(notif, req));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/mark-all-read', async (req, res) => {
    try {
        await Notification.updateMany(req.saas ? {} : { isRead: false }, req.saas ? { $addToSet: { readBy: req.user.id } } : { isRead: true });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/clear-all', async (req, res) => {
    try {
        if (req.saas) await Notification.updateMany({}, { $addToSet: { hiddenBy: req.user.id } });
        else await Notification.deleteMany({});
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        if (req.saas) await Notification.updateOne({ _id: req.params.id }, { $addToSet: { hiddenBy: req.user.id } });
        else await Notification.findByIdAndDelete(req.params.id);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.post('/create', async (req, res) => {
    try {
        const { title, description, type, link } = req.body || {};
        const notif = new Notification({ title, description, type, link });
        await notif.save();
        res.json(notificationForMember(notif, req));
    } catch (err) {
        if (err.name === 'ValidationError') return res.status(400).json({ error: 'Enter a valid notification title and type.' });
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;
