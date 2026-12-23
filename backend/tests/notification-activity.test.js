const test = require('node:test');
const assert = require('node:assert/strict');
const Notification = require('../models/Notification');
const router = require('../routes/notificationRoutes');

async function handle(method, path, request) {
    const route = router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route;
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(value) { this.body = JSON.parse(JSON.stringify(value)); } };
    await route.stack[0].handle(request, response);
    return response;
}

test('a commercial notification read returns the signed-in member’s current status', async t => {
    const member = '000000000000000000000001';
    const other = '000000000000000000000002';
    const row = new Notification({ title: 'Audit', isRead: false, readBy: [other, member], hiddenBy: [other] });
    t.mock.method(Notification, 'findByIdAndUpdate', async () => row);
    const result = await handle('patch', '/:id/read', { saas: {}, user: { id: member }, params: { id: String(row._id) } });
    assert.equal(result.body.isRead, true);
    assert.equal(Object.hasOwn(result.body, 'readBy'), false);
    assert.equal(Object.hasOwn(result.body, 'hiddenBy'), false);
});

test('marking a missing notification read reports its absence', async t => {
    t.mock.method(Notification, 'findByIdAndUpdate', async () => null);
    const result = await handle('patch', '/:id/read', { user: { id: 'member' }, params: { id: '000000000000000000000001' } });
    assert.equal(result.statusCode, 404);
});

test('notification history checks the resolved plan before querying records', async t => {
    const find = t.mock.method(Notification, 'find', () => { throw new Error('Unexpected lookup'); });
    for (const planId of ['starter', 'studio', 'unknown']) {
        const result = await handle('get', '/history', {
            saas: { workspace: { planId } }, query: { planId: 'scale' }, user: { id: 'member' },
        });
        assert.equal(result.statusCode, 403);
        assert.equal(result.body.code, 'PLAN_UPGRADE_REQUIRED');
        assert.equal(result.body.feature, 'activityHistory');
        assert.equal(result.body.requiredPlan, 'scale');
    }
    assert.equal((await handle('get', '/history', { user: { id: 'member' } })).statusCode, 404);
    assert.equal(find.mock.callCount(), 0);
});

test('the bell remains capped at 20 for every plan and Pro history shows up to 100 visible notifications', async t => {
    const member = '000000000000000000000001';
    const limits = [];
    t.mock.method(Notification, 'find', (filter, projection) => {
        assert.deepEqual(filter, { hiddenBy: { $ne: member } });
        assert.equal(String(projection.isRead.$in[0]), member);
        for (const key of ['eventKey', 'readBy', 'hiddenBy']) assert.equal(Object.hasOwn(projection, key), false);
        return {
            lean() { return this; },
            sort(order) { assert.deepEqual(order, { createdAt: -1 }); return this; },
            limit(value) { limits.push(value); return [{ title: 'Task', isRead: true }]; },
        };
    });
    for (const planId of ['starter', 'studio', 'scale']) {
        const req = { saas: { workspace: { planId } }, query: { limit: 9999 }, user: { id: member } };
        for (const path of (planId === 'scale' ? ['/', '/history'] : ['/'])) {
            const result = await handle('get', path, req);
            assert.equal(result.statusCode, 200);
            assert.equal(result.body[0].isRead, true);
            for (const key of ['eventKey', 'readBy', 'hiddenBy']) assert.equal(Object.hasOwn(result.body[0], key), false);
        }
    }
    assert.deepEqual(limits, [20, 20, 20, 100]);
});

test('new manual notification input cannot set delivery keys or another member’s state', async t => {
    t.mock.method(Notification.prototype, 'save', async function () { return this; });
    const body = { title: 'Reminder', description: 'Due today', type: 'Task', link: '/admin/tasks', readBy: ['000000000000000000000001'], eventKey: 'reserved', isRead: true };
    const result = await handle('post', '/create', { body, saas: {}, user: { id: '000000000000000000000001' } });
    assert.equal(result.body.isRead, false);
    assert.equal(result.body.eventKey, undefined);
    assert.equal(result.body.readBy, undefined);
    assert.equal(result.body.title, body.title);
});
