import { homeImage } from '../src/saas/homeScreens.js';
import { STUDIO_PLANS, planAllowance } from '../src/saas/signupIntent.js';
import { workflowLinks } from '../src/saas/workflowLinks.js';

export const quotationTemplate = '/assets/studio-x-os/templates/photography-quotation.csv';

export const workflows = [
  {
    path: workflowLinks.crm.path,
    label: 'Photography CRM',
    title: 'Choosing the Best Photography CRM in India',
    heading: 'How to choose a photography CRM in India.',
    description: 'Compare photography CRM features using one wedding enquiry. Test follow-ups, WhatsApp sharing, UPI details, team access and monthly costs in Studio X OS.',
    intro: 'A couple asks about a December wedding. They know the date, but the venue and guest count are still open. Keep those details with the enquiry so the next conversation starts where the last one ended.',
    screen: 'enquiries',
    alt: 'Studio X OS photography CRM showing sample enquiries, stages and follow-ups.',
    steps: [
      ['Keep one brief for each enquiry', 'Save the event date, location and coverage the couple has in mind. Add a follow-up date for the venue decision. The enquiry stays open while you wait for an answer.', 'enquiries', 'Track enquiries and follow-ups'],
      ['Find the right client', 'Use the client profile to review existing projects and contact details. A returning client can have a new event without a second contact record.', 'contacts', 'Manage client contacts'],
      ['Carry the brief into the booking', 'Create the project from the enquiry. Check the dates and location, then prepare a linked quotation. Keep the enquiry stage current so a scheduled call never gets mistaken for a confirmed shoot.', 'projects-crew', 'Set up a photography project'],
    ],
    example: {
      action: 'Get the CRM checklist',
      printable: true,
      heading: 'Try the same enquiry in each CRM.',
      intro: 'Give each tool a point for every check it passes. Compare the monthly price for the number of people and devices you need, including your own. Print this checklist to take notes during a demo.',
      rows: [
        ['A venue changes', 'Move the reception to a second venue. Can you find the updated brief, the original contact and the next follow-up in under a minute?'],
        ['A client asks on WhatsApp', 'Send a sample quote to yourself. Studio X OS opens WhatsApp for manual sharing. Keep any decisions in the enquiry because chat history does not sync automatically.'],
        ['The couple pays by UPI', 'Check that the issued invoice shows the right payment details. Verify the deposit in your bank, then check the balance after recording it.'],
        ['The team grows', 'Count the owner, team members and signed-in devices. A photographer who uses a laptop and a phone needs two device slots. Custom staff access is available on Pro.'],
      ],
    },
    next: 'Ready to price the shoot?',
    more: workflowLinks.quotes.path,
  },
  {
    path: workflowLinks.quotes.path,
    label: 'Quotations and invoices',
    title: 'Photography Quotation and Invoice Software',
    heading: 'Photography quotations and invoices.',
    description: 'Download a free photography quotation template in INR. See a ₹60,000 wedding example and learn how to issue an invoice and track instalments in Studio X OS.',
    intro: 'For a wedding package, a client might want candid photos, a film and an album. Show each service in the quotation so they can see what the price covers before they accept.',
    screen: 'quote',
    alt: 'Studio X OS quotation editor with sample photography services and prices.',
    steps: [
      ['Price the coverage', 'Start from a saved package or add the services one by one. Check quantities, prices, discounts and tax in the preview. Share the private link with the client, including through WhatsApp.', 'quotations', 'Prepare a photography quotation'],
      ['Review the invoice', 'If you enable draft creation, accepting the quotation prepares an invoice for your team. Review the billing details and payment dates, then issue it to make it visible on the same Smart Link.', 'invoices', 'Review and issue an invoice'],
      ['Track the balance', 'For example, a ₹60,000 booking with a ₹20,000 deposit leaves ₹40,000 due. Set the instalment dates and share the studio’s UPI or bank details. Check the transfer in your bank before you record a receipt.', 'payment-schedules', 'Manage payment schedules'],
    ],
    example: {
      action: 'Get the free quotation template',
      heading: 'A ₹60,000 wedding quotation.',
      intro: 'Photography for eight hours costs ₹30,000 in this example. Add a three-to-five-minute highlights film for ₹20,000 and a 30-page album for ₹10,000. Agree on travel, taxes, delivery dates and rescheduling before sharing.',
      rows: [
        ['Booking · ₹20,000', 'A confirmed deposit leaves ₹40,000. Keep the accepted quotation with the project so you can refer back to the agreed coverage.'],
        ['Shoot day · ₹25,000', 'The second payment brings receipts to ₹45,000. If the couple requests another hour, agree on the extra charge before changing the invoice.'],
        ['Handover · ₹15,000', 'When the last payment arrives, the balance reaches ₹0. Check the receipts against the bank statement before marking the job paid.'],
      ],
      download: quotationTemplate,
    },
    next: 'Planning the shoot next?',
    more: workflowLinks.wedding.path,
  },
  {
    path: workflowLinks.wedding.path,
    label: 'Shoot planning and delivery',
    title: 'Wedding Photography Management Software',
    heading: 'Wedding photography, from shoot to delivery.',
    description: 'Plan a two-day wedding with a sample shoot schedule. Assign crew, track photo and film edits and share delivery updates with the couple in Studio X OS.',
    intro: 'A two-day wedding might need separate crews for the ceremony and reception. Give each team a schedule, then track the film, photo selection and album as separate pieces of work.',
    screen: 'tasks',
    alt: 'Studio X OS production board with editing tasks and upcoming deadlines for a sample studio.',
    steps: [
      ['Put sessions on the calendar', 'Link each session to the project. Check times and locations before the first shoot, especially when the reception is at a different venue.', 'calendar-shoot-day', 'Plan the shoot schedule'],
      ['Give each person a clear assignment', 'With Plus or Pro, assign photographers and videographers to the project and review the crew in Shoot day. On location, check the venue and schedule from your phone.', 'projects-crew', 'Assign project crew'],
      ['Keep internal reviews separate', 'Set deadlines for the photo edit, film and album. Publish the updates you want the couple to see on their Smart Link. Before sharing a delivery folder, check that the client can open it.', 'post-production-delivery', 'Track production and delivery'],
    ],
    example: {
      action: 'See the two-day schedule',
      printable: true,
      heading: 'A two-day wedding schedule.',
      intro: 'Use one project for the couple and separate sessions for each function. Put the arrival time, venue entrance, contact person and a fallback location in each brief. Print this schedule and add the names of your crew before you leave.',
      rows: [
        ['Day 1 · 3 pm', 'The lead photographer checks the outdoor light for the mehendi. If the lawn is closed, confirm the indoor location with the family and update the session before the crew travels.'],
        ['Day 2 · 7 am', 'At the ceremony, one photographer covers the couple and a second covers family reactions. The videographer checks the audio before guests arrive.'],
        ['Day 2 · 5 pm', 'Allow travel time to the reception venue. Confirm the group portrait list with one family member and ask the crew to check the new meeting point.'],
        ['After the reception', 'Confirm two copies of the files before reusing any cards. Assign a photo shortlist, a film review and an album proof separately. Give each a due date and a reviewer.'],
      ],
    },
    next: 'Heading to the venue?',
    more: workflowLinks.mobile.path,
  },
  {
    path: workflowLinks.mobile.path,
    label: 'Mobile web app',
    title: 'Photography Business Management App for Mobile',
    heading: 'Your photography business on your phone.',
    description: 'Use Studio X OS in a mobile browser to check shoot times, update a project and share a private client link. Learn how device limits and local drafts work.',
    intro: 'The couple calls while you are on the way to the venue. Open Studio X OS in your phone’s browser, check the project and update the team before the next session. There’s nothing to install.',
    screen: 'project',
    alt: 'A sample Studio X OS wedding project with its date, location and client actions.',
    phoneFirst: true,
    steps: [
      ['Check the day’s work', 'Sign in on your phone and open Overview. Review the next session and outstanding tasks. Open the project to check the venue and client details before leaving.', 'overview-appearance', 'Find your way around Overview'],
      ['Share one private link', 'From the project, open the Client Smart Link and preview the client view. Confirm the client’s name, the quote and any issued invoice before sending the link to them privately.', 'client-smart-link', 'Review the client view'],
      ['Save your changes', 'If the connection drops, check Offline drafts for supported enquiry, quotation or project note fields. When you reconnect, review the draft and save it to the studio. Invoices need a connection.', 'offline-drafts-activity', 'Recover a local draft'],
    ],
    example: {
      action: 'Check device limits',
      heading: 'Can I use both a phone and a laptop?',
      intro: 'Each signed-in browser profile uses a device slot. A solo photographer who wants to stay signed in on both needs at least two slots. Device limits apply to the whole workspace.',
      rows: STUDIO_PLANS.map(plan => [plan.name, planAllowance(plan) + ' · ₹' + plan.monthlyAmount + ' per month']),
      note: 'Before you sign out to free a device slot, save any local drafts to the studio. Drafts expire after seven days. Signing out or switching studios removes them from that device.',
    },
    next: 'Taking the next booking?',
    more: workflowLinks.crm.path,
  },
];

export function workflowFrame(main) {
  const brand = '<a class="wf-brand" href="/"><img width="36" height="36" alt="" src="/assets/studio-x-os/symbol-color-144-20261108.webp">Studio X OS</a>';
  return `<header>${brand}<!--appearance--><a class="wf-button" href="/signup">Get started</a></header>
  ${main}
  <footer>${brand}<a href="/studio-os/docs">Guides</a><a href="/studio-os/support">Support</a><a href="/studio-os/privacy">Privacy</a><a href="/studio-os/terms">Terms</a></footer>`;
}

// These public product pages work without a session, the app bundle or JavaScript.
export function workflowContent(page, escape) {
  const next = workflows.find(item => item.path === page.more);
  const { example } = page;
  const capture = homeImage(page.screen, page.phoneFirst ? 'phone' : 'desktop', 'vision');
  return workflowFrame(`<main>
    <div class="wf-opening">
      <div>
        <nav aria-label="Breadcrumb"><a href="/">Studio X OS</a> / ${escape(page.label)}</nav>
        <h1>${escape(page.heading)}</h1>
        <p>${escape(page.intro)}</p>
        <div class="wf-actions">
          <a href="#example">${escape(example.action)} ↓</a>
          <a href="/#plans">Compare plans from ₹${STUDIO_PLANS[0].monthlyAmount}/month</a>
        </div>
      </div>
      <figure class="${page.phoneFirst ? 'wf-phone' : 'wf-screen'}"><a href="${capture}">
        <picture>
          <source media="(max-width: 660px)" srcset="${homeImage(page.screen, 'phone', 'vision')}" width="393" height="852">
          <img width="${page.phoneFirst ? 393 : 1440}" height="${page.phoneFirst ? 852 : 900}" fetchpriority="high" src="${capture}" alt="${escape(page.alt)}">
        </picture>
      </a><figcaption>Sample studio · Open full ${page.phoneFirst ? 'phone' : 'desktop'} view</figcaption></figure>
    </div>
    <div class="wf-steps">${page.steps.map(([heading, body, guide, label]) => `<section>
      <h2>${escape(heading)}</h2><p>${escape(body)}</p><a href="/studio-os/docs/${guide}">${escape(label)}</a>
    </section>`).join('')}</div>
    <section id="example" class="wf-example${example.printable ? ' wf-printable' : ''}">
      <div>
        <h2>${escape(example.heading)}</h2>
        <p>${escape(example.intro)}</p>
        ${example.download ? `<a class="wf-button" href="${example.download}" download>Download quotation CSV</a>
          <p class="wf-note">Open the CSV in Google Sheets or Excel with formula conversion enabled. Edit quantities and rates in C8 to D10 and payments in D14 and D15. Save as a Sheet or Excel workbook to keep the formulas. This is a standalone worksheet for estimates.</p>` : ''}
      </div>
      <div>
        <dl>${example.rows.map(([term, detail]) => `<div><dt>${escape(term)}</dt><dd>${escape(detail)}</dd></div>`).join('')}</dl>
        ${example.note ? `<p class="wf-note">${escape(example.note)}</p>` : ''}
      </div>
    </section>
    <aside><h2>${escape(page.next)}</h2><a href="${next.path}">${escape(next.label)} →</a></aside>
  </main>`);
}
