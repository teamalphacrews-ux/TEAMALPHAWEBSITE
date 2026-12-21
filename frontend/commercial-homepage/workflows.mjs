import { homeImage } from '../src/saas/homeScreens.js';
import { STUDIO_PLANS } from '../src/saas/signupIntent.js';

export const workflows = [
  {
    path: '/photography-crm',
    label: 'Photography CRM',
    title: 'Photography CRM for Enquiries and Bookings',
    heading: 'From a first enquiry to a booked shoot.',
    description: 'Manage photography leads, client contacts and follow-ups in Studio X OS. Turn a wedding enquiry into a linked project and quotation without losing the brief.',
    intro: 'A couple asks about a December wedding. They know the date, but the venue and guest count are still open. Keep those details with the enquiry so the next conversation starts where the last one ended.',
    screen: 'enquiries',
    alt: 'Studio X OS photography CRM showing sample enquiries, stages and follow-ups.',
    steps: [
      ['Keep one brief for each enquiry', 'Save the event date, location and coverage the couple has in mind. Add a follow-up date for the venue decision. The enquiry stays open while you wait for an answer.', 'enquiries', 'Track enquiries and follow-ups'],
      ['Find the right client', 'Use the client profile to review existing projects and contact details. A returning client can have a new event without a second contact record.', 'contacts', 'Manage client contacts'],
      ['Carry the brief into the booking', 'Create the project from the enquiry. Check the dates and location, then prepare a linked quotation. Keep the enquiry stage current so a scheduled call never gets mistaken for a confirmed shoot.', 'projects-crew', 'Set up a photography project'],
    ],
    next: 'Ready to price the shoot?',
    more: '/photography-quotations-invoices',
  },
  {
    path: '/photography-quotations-invoices',
    label: 'Quotations and invoices',
    title: 'Photography Quotation and Invoice Software',
    heading: 'Photography quotes and invoices.',
    description: 'Create photography quotations, issue invoices and share instalment dates, UPI and bank details through one private client link with Studio X OS.',
    intro: 'For a wedding package, a client might want candid photos, a film and an album. Show each service in the quotation so they can see what the price covers before they accept.',
    screen: 'quote',
    alt: 'Studio X OS quotation editor with sample photography services and prices.',
    steps: [
      ['Price the coverage', 'Start from a saved package or add the services one by one. Check quantities, prices, discounts and tax in the preview. Share the private link with the client, including through WhatsApp.', 'quotations', 'Prepare a photography quotation'],
      ['Review the invoice', 'If you enable draft creation, accepting the quotation prepares an invoice for your team. Review the billing details and payment dates, then issue it to make it visible on the same Smart Link.', 'invoices', 'Review and issue an invoice'],
      ['Track the balance', 'For example, a ₹60,000 booking with a ₹20,000 deposit leaves ₹40,000 due. Set the instalment dates and share the studio’s UPI or bank details. Check the transfer in your bank before you record a receipt.', 'payment-schedules', 'Manage payment schedules'],
    ],
    next: 'Planning the shoot next?',
    more: '/photography-workflow',
  },
  {
    path: '/photography-workflow',
    label: 'Shoot planning and delivery',
    title: 'Photography Workflow and Shoot Scheduling Software',
    heading: 'Plan the shoot and follow every edit.',
    description: 'Schedule photography sessions, assign crew and track editing, reviews and album delivery. Share selected production updates with clients in Studio X OS.',
    intro: 'A two-day wedding might need separate crews for the ceremony and reception. Give each team a schedule, then track the film, photo selection and album as separate pieces of work.',
    screen: 'tasks',
    alt: 'Studio X OS production board with editing tasks and upcoming deadlines for a sample studio.',
    steps: [
      ['Put sessions on the calendar', 'Link each session to the project. Check times and locations before the first shoot, especially when the reception is at a different venue.', 'calendar-shoot-day', 'Plan the shoot schedule'],
      ['Give each person a clear assignment', 'With Plus or Pro, assign photographers and videographers to the project and review the crew in Shoot day. On location, check the venue and schedule from your phone.', 'projects-crew', 'Assign project crew'],
      ['Keep internal reviews separate', 'Set deadlines for the photo edit, film and album. Publish the updates you want the couple to see on their Smart Link. Before sharing a delivery folder, check that the client can open it.', 'post-production-delivery', 'Track production and delivery'],
    ],
    next: 'Taking the next booking?',
    more: '/photography-crm',
  },
];

// These public product pages work without a session, the app bundle or JavaScript.
export function workflowContent(page, escape) {
  const next = workflows.find(item => item.path === page.more);
  const brand = '<a class="wf-brand" href="/"><img width="36" height="36" alt="" src="/assets/studio-x-os/symbol-color-144-20261108.webp">Studio X OS</a>';
  return `<header>${brand}<a class="wf-button" href="/signup">Get started</a></header>
  <main>
    <div class="wf-opening">
      <div>
        <nav aria-label="Breadcrumb"><a href="/">Studio X OS</a> / ${escape(page.label)}</nav>
        <h1>${escape(page.heading)}</h1>
        <p>${escape(page.intro)}</p>
        <a href="/#plans">Compare plans from ₹${STUDIO_PLANS[0].monthlyAmount}/month</a>
      </div>
      <figure><a href="${homeImage(page.screen, 'desktop')}">
        <picture>
          <source media="(max-width: 660px)" srcset="${homeImage(page.screen, 'phone')}" width="393" height="852">
          <img width="1440" height="900" fetchpriority="high" src="${homeImage(page.screen, 'desktop')}" alt="${escape(page.alt)}">
        </picture>
      </a><figcaption>Sample studio · Open full desktop view</figcaption></figure>
    </div>
    <div class="wf-steps">${page.steps.map(([heading, body, guide, label]) => `<section>
      <h2>${escape(heading)}</h2><p>${escape(body)}</p><a href="/studio-os/docs/${guide}">${escape(label)}</a>
    </section>`).join('')}</div>
    <aside><h2>${escape(page.next)}</h2><a href="${next.path}">${escape(next.label)} →</a></aside>
  </main>
  <footer>${brand}<a href="/studio-os/docs">Guides</a><a href="/studio-os/support">Support</a><a href="/studio-os/privacy">Privacy</a><a href="/studio-os/terms">Terms</a></footer>`;
}
