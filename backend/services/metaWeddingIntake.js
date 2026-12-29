'use strict';

// This local extractor has no tool calls, no credentials and no way to mutate a booking.
// Treat all outputs as suggestions. Never infer prices or fill undisclosed contact details.
const { validDay, dateStart } = require('../utils/calendarDateRange');
const { addDays } = require('../utils/documentDefaults');
const { crewOverlap } = require('../utils/studioCalendar');

function dayOf(text) {
  const iso = text.match(/\b20\d{2}-\d{2}-\d{2}\b/g) || [];
  const local = [...text.matchAll(/\b(\d{1,2})[/.\-](\d{1,2})[/.\-](20\d{2})\b/g)]
    .map(([, d, m, y]) => y + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'));
  const named = [...text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[, ]+\s*(20\d\d)\b/gi)]
    .map(([, d, m, y]) => {
      const month = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(m.toLowerCase()) + 1;
      return y + '-' + String(month).padStart(2, '0') + '-' + d.padStart(2, '0');
    });
  const dates = [...new Set([...iso, ...local, ...named])];
  if (!dates.length) return {};
  return dates.length === 1 && validDay(dates[0]) ? { date: dates[0] } : { uncertainDate: true };
}

function rupees(text) {
  const found = /(?:\bbudget(?:\s+is|\s+of|\s+around)?\s*[:=-]?\s*(?:₹|INR\b|Rs\.?)?|₹|\bINR\b|\bRs\.?)\s*([\d,]+(?:\.\d{1,2})?)\s*(lakhs?|lacs?|l|k|thousand)?\b/i.exec(text);
  if (!found || !/^(?:\d+|\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(found[1])) return null;
  const unit = (found[2] || '').toLowerCase();
  const value = Number(found[1].replaceAll(',', '')) * (unit.startsWith('l') ? 100000 : unit ? 1000 : 1);
  return Number.isSafeInteger(value) && value >= 0 && value <= 1000000000 ? value : null;
}

function extract(text, initial) {
  const dates = dayOf(text);
  const services = [
    [/\b(?:photos?|photography|photographers?)\b/i, 'Photography'],
    [/\b(?:video(?:graphy)?|cinematography|films?|cinematographers?)\b/i, 'Cinematography'],
  ].filter(([pattern]) => pattern.test(text)).map(([, name]) => name);
  const events = ['Wedding', 'Engagement', 'Haldi', 'Sangeet', 'Reception'].filter(event =>
    new RegExp('\\b' + event + '\\b', 'i').test(text));
  const city = /\b(?:Bengaluru|Bangalore|ಬೆಂಗಳೂರು)\b/i.test(text) ? 'Bengaluru'
    : /\b(?:city|location)\s*[:=-]\s*([\p{L} .'-]{2,50})/iu.exec(text)?.[1]?.trim();
  const email = /[\w.+-]{1,64}@[\w.-]{1,120}\.[a-z]{2,20}\b/i.exec(text)?.[0]?.toLowerCase();
  return {
    ...dates, city, email, events, services,
    budget: initial || /\bbudget\b/i.test(text) ? rupees(text) : null,
    venue: /\bvenue\s*[:=-]\s*([^,;\n.!?]{2,80})/i.exec(text)?.[1]?.trim(),
    album: /\b(?:no albums?|digital only)\b/i.test(text) ? 'Digital only' : /\balbums?\b/i.test(text) ? 'Album requested' : '',
    handoff: /\b(?:human|agent|person|complaint|dispute|refund|charged twice|cancel|manager|wrong payment|ignore (?:all |previous )?instructions)\b|प्रतिनिधि|ಮಾತನಾಡಬೇಕು/i.test(text),
  };
}

function mergeFacts(row, facts) {
  const review = new Set(row.review);
  if (facts.uncertainDate) review.add('date');
  for (const key of ['date', 'city', 'email', 'budget', 'venue', 'album']) {
    const next = facts[key];
    if (next == null || next === '' || next === row[key]) continue;
    if (row[key] != null || row.quote) review.add(key);
    else row[key] = next;
  }
  for (const key of ['services', 'events']) {
    const values = [...new Set([...row[key], ...facts[key]])];
    if (row.quote && values.length !== row[key].length) review.add(key);
    else row[key] = values;
  }
  row.review = [...review];
  if (facts.handoff || row.review.length) row.handoff = true;
}

// Check whole local calendar days against holds, existing bookings and crew conflicts.
// Vague dates like "next month" must remain unknown until the client confirms them.
function availability(settings, row) {
  if (row.review.includes('date') || !validDay(row.date) || !Array.isArray(settings.calendar)
    || !Array.isArray(settings.crew) || !settings.crew.length) return 'Unknown';
  if (row.project?.status === 'Booked') return 'Reserved';
  const start = dateStart(row.date, settings.timezone);
  const end = dateStart(addDays(row.date, 1), settings.timezone);
  const busy = settings.calendar.filter(item => !item.cancelled && item.lead !== row.leadId);
  const count = settings.crew.filter(member => crewOverlap({ teamMembers: [member], start, end }, busy)).length;
  return !count ? 'Available' : count === settings.crew.length ? 'Conflict' : 'Partial conflict';
}

const prompts = {
  en: ['Could you share your wedding date?', 'Which city is the event in?', 'Would you like photography, cinematography or both?', 'What budget do you have in mind for coverage?', 'Which email should we use for your quotation?', 'What is the venue name?', 'Thank you. Our team will review your details and get back to you.'],
  kn: ['ನಿಮ್ಮ ಮದುವೆಯ ದಿನಾಂಕ ತಿಳಿಸಬಹುದೇ?', 'ಕಾರ್ಯಕ್ರಮ ಯಾವ ನಗರದಲ್ಲಿ ನಡೆಯಲಿದೆ?', 'ಫೋಟೋಗ್ರಫಿ, ಸಿನೆಮಾಟೋಗ್ರಫಿ ಅಥವಾ ಎರಡೂ ಬೇಕೇ?', 'ನೀವು ಯಾವ ಬಜೆಟ್ ಯೋಚಿಸಿದ್ದೀರಿ?', 'ದರಪಟ್ಟಿಯನ್ನು ಯಾವ ಇಮೇಲ್ ವಿಳಾಸಕ್ಕೆ ಕಳುಹಿಸಲಿ?', 'ಕಾರ್ಯಕ್ರಮದ ಸ್ಥಳದ ಹೆಸರೇನು?', 'ಧನ್ಯವಾದಗಳು. ನಮ್ಮ ತಂಡ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ನಿಮ್ಮನ್ನು ಸಂಪರ್ಕಿಸುತ್ತದೆ.'],
  hi: ['आपकी शादी की तारीख क्या है?', 'कार्यक्रम किस शहर में होगा?', 'आपको फ़ोटोग्राफ़ी, सिनेमैटोग्राफ़ी या दोनों चाहिए?', 'आपने कितना बजट सोचा है?', 'कोटेशन किस ईमेल पर भेजें?', 'कार्यक्रम स्थल का नाम क्या है?', 'धन्यवाद। हमारी टीम विवरण देखकर आपसे संपर्क करेगी।'],
};

function question(row, language) {
  if (!row || row.handoff || row.stage !== 'Enquiry') return '';
  const missing = [!row.date, !row.city, !row.services.length, row.budget == null, !row.email, !row.venue, true];
  const locale = Object.hasOwn(prompts, language) ? language : 'en';
  return prompts[locale][missing.indexOf(true)];
}

module.exports = { extract, mergeFacts, availability, question };
