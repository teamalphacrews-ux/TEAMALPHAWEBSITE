// Shared lead contact normalisation and Meta attribution field list.
//
// Normalised keys exist so the same person arriving through different
// channels (Meta lead form, WhatsApp, website enquiry) can be matched
// despite formatting differences such as "+91 98765 43210" vs "919876543210".

const ATTRIBUTION_FIELDS = [
    'source', 'metaLeadId',
    'campaignId', 'campaignName',
    'adsetId', 'adsetName',
    'adId', 'adName',
    'formId', 'formName',
    'pageId', 'whatsappConversationId',
];

function normalizeEmail(value) {
    if (typeof value !== 'string') return undefined;
    const email = value.trim().toLowerCase();
    return email || undefined;
}

function normalizePhone(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return undefined;
    let digits = String(value).replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    return digits || undefined;
}

// Keys that should all match the same stored normalised phone. A local
// 10-digit number and the same number with a country code are treated as
// one contact; a leading trunk "0" is ignored.
function phoneMatchKeys(value) {
    const digits = normalizePhone(value);
    if (!digits) return [];
    const keys = new Set([digits]);
    if (digits.startsWith('0') && digits.length > 7) keys.add(digits.slice(1));
    if (digits.length > 10) keys.add(digits.slice(-10));
    return [...keys];
}

function phonesMatch(first, second) {
    const keys = new Set(phoneMatchKeys(first));
    return phoneMatchKeys(second).some(key => keys.has(key));
}

module.exports = { ATTRIBUTION_FIELDS, normalizeEmail, normalizePhone, phoneMatchKeys, phonesMatch };
