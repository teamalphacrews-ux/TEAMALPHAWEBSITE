const test = require('node:test');
const assert = require('node:assert/strict');
const Lead = require('../models/Lead');
const { normalizeEmail, normalizePhone, phoneMatchKeys, phonesMatch } = require('../utils/leadAttribution');
const { validateEnquiry, mergeLeadFields } = require('../utils/enquiryWebhook');

test('phone-only WhatsApp lead validates; email-only validates; neither is rejected', async () => {
    const phoneOnly = new Lead({
        name: 'WhatsApp Lead', phone: '+91 98765 43210', source: 'whatsapp',
        campaignId: '120210000000001', campaignName: 'Wedding Leads — Bengaluru',
        consent: { optedIn: true, source: 'whatsapp', at: new Date('2026-12-22T10:00:00Z') },
    });
    await phoneOnly.validate();
    assert.equal(phoneOnly.email, undefined);
    assert.equal(phoneOnly.normalizedPhone, '919876543210');
    assert.equal(phoneOnly.campaignName, 'Wedding Leads — Bengaluru');
    assert.equal(phoneOnly.consent.optedIn, true);

    const emailOnly = new Lead({ name: 'Email Lead', email: '  Couple@Example.COM ' });
    await emailOnly.validate();
    assert.equal(emailOnly.email, 'couple@example.com');
    assert.equal(emailOnly.normalizedEmail, 'couple@example.com');

    await assert.rejects(new Lead({ name: 'No Contact' }).validate(), /email or phone/i);
    await assert.rejects(new Lead({ name: 'Blank Contact', email: ' ', phone: '' }).validate(), /email or phone/i);
});

test('attribution fields persist on the model with reporting and dedupe indexes', async () => {
    const lead = new Lead({
        name: 'Meta Lead', email: 'meta@example.com', phone: '919876543210',
        source: 'meta-lead-form', metaLeadId: 'leadgen-123',
        campaignId: 'c1', campaignName: 'Campaign', adsetId: 'as1', adsetName: 'Ad Set',
        adId: 'ad1', adName: 'Ad', formId: 'f1', formName: 'Form', pageId: 'p1',
        whatsappConversationId: '507f1f77bcf86cd799439011',
        firstContactedAt: new Date('2026-12-22T09:00:00Z'),
        qualifiedAt: new Date('2026-12-22T11:00:00Z'),
    });
    await lead.validate();
    assert.equal(lead.metaLeadId, 'leadgen-123');
    assert.equal(String(lead.whatsappConversationId), '507f1f77bcf86cd799439011');
    assert.equal(lead.qualifiedAt.toISOString(), '2026-12-22T11:00:00.000Z');

    const indexes = Lead.schema.indexes();
    const metaIndex = indexes.find(([fields]) => fields.metaLeadId === 1);
    assert.equal(metaIndex[1].unique, true);
    assert.equal(metaIndex[1].sparse, true);
    assert.ok(indexes.some(([fields]) => fields.normalizedPhone === 1));
    assert.ok(indexes.some(([fields]) => fields.normalizedEmail === 1));
    assert.ok(indexes.some(([fields]) => fields.source === 1 && fields.campaignId === 1));
});

test('contact normalisation matches formatting variants of the same person', () => {
    assert.equal(normalizePhone('+91 98765 43210'), '919876543210');
    assert.equal(normalizePhone('0091-98765-43210'), '919876543210');
    assert.equal(normalizeEmail('  A@B.in '), 'a@b.in');
    assert.ok(phonesMatch('+91 98765 43210', '919876543210'));
    assert.ok(phonesMatch('9876543210', '+91 98765 43210'));
    assert.ok(phonesMatch('09876543210', '+91 98765 43210'));
    assert.equal(phonesMatch('+91 98765 43210', '+91 90000 11111'), false);
    assert.ok(phoneMatchKeys('+91 98765 43210').includes('9876543210'));
});

test('webhook validation accepts phone-only leads with attribution and consent', () => {
    const { lead } = validateEnquiry({
        name: 'WA Lead', phone: '+91 98765 43210', source: 'whatsapp',
        campaignId: 'c1', campaignName: 'Click to WhatsApp',
        consent: { optedIn: true, source: 'whatsapp', at: '2026-12-22T10:00:00Z', details: 'Agreed on WhatsApp' },
        firstContactedAt: '2026-12-22T10:05:00Z',
    }, 'wa-1');
    assert.equal(lead.email, undefined);
    assert.equal(lead.normalizedPhone, '919876543210');
    assert.equal(lead.campaignName, 'Click to WhatsApp');
    assert.equal(lead.consent.optedIn, true);
    assert.equal(lead.firstContactedAt.toISOString(), '2026-12-22T10:05:00.000Z');

    const meta = validateEnquiry({ name: 'Meta Lead', email: 'm@example.com', metaLeadId: 'leadgen-9' }, 'meta-1');
    assert.equal(meta.lead.source, 'meta-lead-form');

    for (const body of [
        { name: 'No Contact' },
        { name: 'Bad WA ID', phone: '+91 98765 43210', whatsappConversationId: 'not-an-id' },
        { name: 'Bad Consent', phone: '+91 98765 43210', consent: { optedIn: 'yes' } },
        { name: 'Bad Consent Field', phone: '+91 98765 43210', consent: { role: 'admin' } },
        { name: 'Bad Date', phone: '+91 98765 43210', qualifiedAt: 'not-a-date' },
    ]) {
        assert.throws(() => validateEnquiry(body, 'bad-1'), { status: 400 });
    }
});

test('merge refreshes attribution, fills blanks and keeps existing identity', () => {
    const existing = {
        name: 'Original Name', phone: '+91 98765 43210', status: 'Follow-up',
        notes: 'First enquiry', firstContactedAt: new Date('2026-12-20T10:00:00Z'),
    };
    const incoming = validateEnquiry({
        name: 'Changed Name', email: 'couple@example.com', phone: '919876543210',
        source: 'meta-lead-form', metaLeadId: 'leadgen-42', campaignName: 'Wedding Leads',
        eventType: 'Wedding', notes: 'Asked about December dates',
        firstContactedAt: '2026-12-22T10:00:00Z', qualifiedAt: '2026-12-22T12:00:00Z',
    }, 'merge-1').lead;
    const set = mergeLeadFields(existing, incoming);
    assert.equal(set.campaignName, 'Wedding Leads');
    assert.equal(set.metaLeadId, 'leadgen-42');
    assert.equal(set.email, 'couple@example.com');
    assert.equal(set.eventType, 'Wedding');
    assert.equal(set.name, undefined);
    assert.equal(set.status, undefined);
    assert.match(set.notes, /First enquiry\nAsked about December dates/);
    assert.equal(set.firstContactedAt.toISOString(), '2026-12-20T10:00:00.000Z');
    assert.equal(set.qualifiedAt.toISOString(), '2026-12-22T12:00:00.000Z');
    assert.equal(set.normalizedPhone, '919876543210');
    assert.equal(set.normalizedEmail, 'couple@example.com');
});
