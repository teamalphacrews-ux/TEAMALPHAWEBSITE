// Reviewed member guidance. IDs are persistent conversation references.
// Access and routing belong here, never in operator-provided article text.
const managers = ['owner', 'admin'];
const all = [...managers, 'staff'];
const entries = [];
function article(id, module, segment, permission, source, title, symptoms, causes, answer, steps, verification, flags = {}) {
  const checks = steps.split('|');
  entries.push({
    id, module, path: segment ? '/admin/' + segment : '/admin', source: '/docs/' + source,
    title, symptoms, causes, answer, checks, verification,
    escalation: 'If you cannot verify the result, contact support with the step and error wording. Leave private details out.',
    versions: ['1.0.0'], plans: ['starter', 'studio', 'scale'], roles: all,
    permissions: permission ? permission.split(' ') : [], ...flags,
  });
}

article('share-quote','quotes','quotations','quotations','quotations#review-share',
  'Share a quote with a client','send quotation preview customer WhatsApp proposal email',
  'An unsaved revision or an unavailable share control can stop sharing.',
  'In Quotations, open the draft and choose Save to studio. On a phone it’s under Actions. Check Preview, then choose Share or Share link.',
  'Check the client, items and total. For an accepted quote, open Smart client link from the detail view.|Choose Copy link or Share via WhatsApp. Confirm the recipient before sending. Preparing the link does not send an email.',
  'Open the Smart Link yourself and confirm it shows the saved version.', { roles: managers, full: true, write: true });
article('review-quote','quotes','quotations','quotations','quotations#setup',
  'Find a quotation or check a draft','price missing quote editor create draft pricing',
  'The draft may belong to another project or still need pricing.',
  'Open Quotations and check the linked project before reviewing the draft.',
  'Match the client and event date.|Check quantities and unit prices against each item in the draft.',
  'The intended client, coverage and total appear together.');
article('quote-access','quotes','quotations','quotations','troubleshooting#record-visibility',
  'Why Share is unavailable on a quote','share quote quotation send missing button',
  'Sharing can expose connected records, so it needs broader access than viewing a quote.',
  'Your current access does not allow sharing a draft quote. Ask the studio owner to review it and share the client link.',
  'Confirm you are in the right studio and viewing the intended quotation.|Do not forward an old link as a workaround.',
  'An authorized member can check the recipient and version.', { restrictedShare: true });
article('client-link','client-link','quotations','quotations','client-smart-link#share',
  'A client cannot open a Smart Link','expired invalid client link broken access denied open',
  'The link may be outdated or the relevant document may not be visible.',
  'Check the current Smart Link from the linked quotation. Never paste a private link or access token into support.',
  'Use Open smart client link and check which document appears.|Review its visibility and publication status. If it still fails, note the error wording without the URL.',
  'The intended client can open the correct published view.', { full: true, roles: managers });
article('invoice-review','invoices','invoices','invoices','invoices#issue',
  'Review an invoice before issue','create invoice bill issue draft approve share',
  'A draft is separate from an issued invoice.',
  'Open the invoice and resolve the review questions before choosing Approve & issue.',
  'Check the billing details, total and payment schedule.|Use Preview to inspect the client copy before sharing.',
  'The intended invoice is marked issued with the correct balance.', { roles: managers, write: true });
article('payment-pending','invoices','invoices','invoices','payment-schedules#receipts',
  'Client paid but the invoice still shows pending','payment paid pending transaction receipt reconciliation sync balance not updated UPI',
  'A receipt may still be processing or linked to another invoice.',
  'Do not ask the client to pay again or mark it paid manually. Compare the invoice with the payment provider’s confirmed status.',
  'Open the issued invoice and check the installment, recorded receipts and remaining balance.|If the provider confirms payment but the balance disagrees, contact support for reconciliation. Do not share bank details.',
  'A single matching receipt and the correct remaining balance are visible.', { escalation: 'Escalate a confirmed mismatch or duplicate charge without attempting another payment.' });
article('gallery-stalled','galleries','studio-projects','projects galleries','projects-crew#coordinate',
  'Gallery upload or preview stopped','gallery upload stuck percent processing album selection download quota preview photos',
  'A transfer and a preview can stop at different stages.',
  'Keep the originals and avoid starting another upload. This workspace routes galleries to Projects. I cannot verify an external upload job or storage quota here.',
  'Check whether the storage service shows a transfer in progress or a completed upload with a missing preview.|Check free space in that service and note the stalled stage. If the status is unclear, request support.',
  'Confirm that the original and its preview both open at the storage destination.', { gap: 'External upload state, quota, album selection and recovery are unavailable here.' });
article('permissions','account','account','','troubleshooting#record-visibility',
  'A button or record is missing','missing button option invisible permission denied role hidden restricted access add',
  'The current studio, filters, publication state or permissions can change what you see.',
  'Check the current studio and clear any view filters. Access to a screen does not always include permission to perform the action.',
  'Check the record status and your current view.|Ask the studio owner to confirm your role and module access if the control is still missing.',
  'The expected control is available to a member with the required access.');
article('overview','overview','','overview','overview-appearance#choose-view',
  'Restore a hidden Overview card','dashboard overview cards insights today layout',
  'Changing views can hide a card.',
  'Open Overview and check View options for the active layout.',
  'Check whether Today or Insights is selected.|Review which cards are visible in this view.',
  'The intended cards appear when you return to Overview.');
article('enquiry','enquiries','crm','enquiries','enquiries#follow-through',
  'Check an enquiry that did not save','lead enquiry update conflict failed invalid follow up',
  'The enquiry may have changed since you opened it.',
  'Keep any unsaved notes and reopen the enquiry before retrying.',
  'Compare the saved event details and follow-up with your changes.|Resolve any field warning and avoid overwriting another person’s update.',
  'The latest details appear on the same enquiry after reopening.');
article('contacts','contacts','contacts','contacts','contacts#create-contact',
  'Find a client before adding a contact','client duplicate contact search profile',
  'An existing contact may already hold the details.',
  'Search Contacts for the client before creating another record.',
  'Check name and contact details.|Review linked work on the matching profile.',
  'The correct profile contains the intended work.');
article('projects','projects','studio-projects','projects','projects-crew#project-setup',
  'Find a project or booking','booking project order event missing timeline',
  'A filter or a different client link can hide the booking.',
  'In Projects, check the active filters and locate the booking by event date.',
  'Match the client and date.|Open the project to inspect the next step.',
  'The project shows the expected event and client.');
article('calendar','calendar','calendar','calendar','calendar-shoot-day#calendar',
  'Locate a scheduled event','calendar schedule event missing date today agenda',
  'The selected date or crew filter may exclude the event.',
  'Open Calendar and check the event date and crew filter.',
  'Select the event month and day.|Check All crew and compare Agenda with the month view.',
  'The correct event appears on the selected day.');
article('shoot-day','shoot-day','shoot-day','calendar','calendar-shoot-day#shoot-day',
  'Check shoot day details','shoot day checklist venue schedule',
  'The wrong date can show a different event.',
  'Choose the shoot date and check the event before using its checklist.',
  'Check the venue and scheduled time.|Review the current checklist for that event.',
  'The event and checklist refer to the same shoot.');
article('crew','crew','crew','crew','projects-crew#coordinate',
  'Check a crew assignment','assign photographer crew reminder scheduling',
  'A scheduled event may be missing an assignment.',
  'Crew management requires Plus or Pro. Review the existing crew assignment before sending any reminder.',
  'Check the selected person and event date.|If delivery is uncertain, verify receipt before trying again.',
  'The right person appears on the intended date.');
article('tasks','tasks','post-production','production','post-production-delivery#tasks',
  'Find an editing task','tasks board deadline post production editing assignee',
  'A stage or assignment filter may hide the task.',
  'Open Tasks and compare Board and List for the same project.',
  'Check Filters and the task stage.|Review the deliverable, assignee and due date.',
  'The expected task appears under its project.');
article('delivery','production','post-production','production','post-production-delivery#publish',
  'Check delivery progress visible to clients','delivery production client visible progress deliverable edit',
  'Internal task details are separate from published updates.',
  'Open the project task and check whether its update is client-visible.',
  'Review the deliverable and stage.|Ask the authorized member to check the client view before sharing.',
  'Only the intended progress appears in the client view.');
article('finance','finance','finance','finance','finance#views',
  'Compare finance balances','finance ledger expenses payments bookings register cash',
  'Bookings, invoices and ledger entries describe different records.',
  'Check which Finance register you are viewing before comparing balances.',
  'Read the register description and period.|Open the underlying record and compare the status. Avoid duplicate entries.',
  'The register total matches the records for that period.', { full:true });
article('templates','templates','quote-templates','quotations','quotations#templates',
  'Check a quotation template','pricing template package terms',
  'An existing draft may contain different values from a template.',
  'Review the package and starting terms in Quote templates.',
  'Check that the template has a name of 1 to 120 characters and a validity period of 1 to 365 whole days.|Compare the package and starting price with the specific draft.',
  'The draft reflects the agreed package.', { roles: managers });
article('settings','settings','settings','settings','studio-settings#identity-documents',
  'Review studio settings','branding identity logo documents settings appearance preferences theme',
  'Personal appearance and studio document defaults serve different purposes.',
  'Use Settings to find the preference or studio default you want to review.',
  'For personal display preferences, check My workspace.|For documents, check Brand & documents and preview the result.',
  'The intended screen or document shows the expected setting.');
article('subscriptions','subscriptions','subscription','settings','team-access#plan',
  'Check subscription and seat availability','subscription plan seats trial expired renewal billing read only upgrade monthly limit quota allowance',
  'Your plan, a monthly limit or an expired trial can restrict changes.',
  'Check the current plan, seats and monthly usage in Workspace & plan. Enquiries, clients, projects, quotations and invoices each allow 20 new records on Starter, 60 on Plus and unlimited records on Pro.',
  'Monthly counts reset on the first day in your studio’s time zone. Deleting records does not restore slots.|For seat limits, count active members and pending invitations. Ask the owner to review your plan and subscription status.',
  'The displayed plan and member count allow the intended action.', { full:true });
article('team','team','users','team','team-access#invitations',
  'Review member access','team invitation invite member staff permissions',
  'Membership and module access are separate checks.',
  'Check the intended studio and member in Team & access.',
  'Review the invitation status.|Check assigned modules without sharing anyone’s invitation link.',
  'The member can open the intended modules.',{ roles: managers, full:true });
article('connection','integrations','integrations','integrations','integrations-ai#readiness',
  'Check an integration or assistant connection','AI assistant unavailable provider timeout configuration integration rate limit',
  'The provider may be unavailable or the connection may need review.',
  'Open Integrations and read the connection status. AI drafting requires Studio X Pro. Never share credentials with support.',
  'Confirm the intended provider and available controls.|If the test failed, note the error wording. Let the owner review the connection.',
  'The connection test succeeds for the intended provider.', { roles: managers });
article('email','email','email','email','email#connect',
  'Check a Gmail connection','email Gmail mailbox reconnect inbox unavailable permission',
  'Signing in with Google does not connect Gmail.',
  'Open Email and check the connected account.',
  'Check whether Connect Gmail appears.|Ask the authorized member to review the connection if the expected inbox is missing.',
  'The correct mailbox appears in Email.', { roles: managers });
article('whatsapp','whatsapp','whatsapp','whatsapp','whatsapp#identify-route',
  'Check the available WhatsApp route','whatsapp message unavailable send template opt in',
  'A direct link and a connected business inbox have different requirements.',
  'Check the controls shown in WhatsApp. A connected inbox is not available in every workspace.',
  'Check the intended recipient and consent.|If delivery is unclear, verify receipt before repeating the message.',
  'The expected conversation is visible in the intended service.', { gap: 'Connected WhatsApp provider calls are restricted in independent studios.' });
article('team-chat','team-chat','team-chat','teamChat','team-access#team-chat',
  'Find a conversation in Team chat','internal channel general direct message teammate meeting schedule reply search messages pin emoji reaction voice note video call alert sounds attachment file star archive',
  'Shared channels and direct messages have different audiences.',
  'Open Communication → Team chat. On a phone, open More first. Tap the channel title to see Members. Owners, administrators and channel creators in the chat can choose Everyone or Selected, add or remove teammates and save changes. Tap a name to see their profile and role. Direct messages are visible only to the two participants.',
  'Check that you are in the intended workspace and conversation.|Tap the microphone for a voice note or the plus button to share a file up to 8 MB. Hold a message to react or star it privately.|For a call, choose the phone or video icon. Open Alert sounds to enable or test your alerts.|Tap the plus button and choose Create meeting. In a group, choose Whole group or One person. A private invitation goes to your direct chat. Select Add to calendar on a meeting to download it.|Owners and administrators with Tasks access can select Assign task from the plus menu. Everyone in the conversation can see the task card.',
  'The selected conversation shows the expected update or meeting details.');
article('team-chat-storage','team-chat','team-chat','teamChat','team-access#team-chat',
  'Team chat storage is full','chat storage full cannot send message chat storage limit',
  'The service could not allocate the storage it needs to save a chat update.',
  'Keep your draft open. Contact Studio X OS support with the error wording and time. Leave out the conversation and any attachments.',
  'Do not delete messages or reset your studio.|After support confirms service is restored, check the conversation for your message before trying again.',
  'Your message appears once and stays visible when you reopen the conversation.');
article('project-chat','team-chat','team-chat','teamChat projects','team-access#team-chat',
  'Assign teammates in project chat','project chat assign team assignments discussion responsibility',
  'Teammates need both Team chat and Projects access to appear in the assignment list.',
  'In Team chat, open Project chat and select the project. All teammates with both permissions can read the discussion. Owners and administrators can choose Assign team to record who is responsible.',
  'Check the project name and select the teammates.|Choose Save assignments. This does not change permissions or crew bookings.',
  'The selected names appear in the project discussion.', { roles: managers, write: true });
article('client-support','support','chats','support','client-support#find-thread',
  'Find a client conversation','client support chat conversation thread reply',
  'The client thread belongs to the project context.',
  'Open Client support and check the intended project before replying.',
  'Match the client and project.|Review the latest message and status.',
  'You see the intended client conversation.');
article('notifications','notifications','activity-log','activity','offline-drafts-activity#activity',
  'Review a notification','activity alerts notifications history unread',
  'A filter or a previously read alert can change the list.',
  'Open the notification bell for recent updates. On Studio X Pro, open Activity for earlier entries.',
  'Check the activity time.|Compare the entry with the associated record before clearing anything.',
  'The expected update appears in the list.',{ full: true });
article('backup','data','data','data','backups#create',
  'Check backup readiness','backup download archive drive failed storage restore recovery',
  'The destination or connection may not be ready.',
  'Open Data & backups and check readiness before attempting a backup.',
  'Confirm the intended storage destination.|Check the most recent completed archive. Never upload an archive to support.',
  'The expected archive is present at the intended destination.',{ full:true, roles:managers });
article('reset-status','data','settings','settings data','troubleshooting#connection-errors',
  'A studio reset did not complete','reset blocked cleanup pending failed safety maintenance expired',
  'Maintenance may be incomplete or cleanup may need operator review.',
  'Do not start another reset or clear a safety block. In Settings, check the existing reset status.',
  'Use Check reset status if available.|If the operation is blocked, contact support with the error wording and time. Never share the backup.',
  'The existing operation has a clear final status.',{ full:true, roles:['owner'] });
article('offline','offline','offline-drafts','data','offline-drafts-activity#drafts',
  'Find a draft saved on this device','offline drafts local device lost sync',
  'A device copy is separate from the saved studio record.',
  'Use Offline drafts on the original device and browser. Keep the local copy until you confirm the saved version.',
  'Check which studio and browser profile are open.|Compare the local copy to the saved studio version before restoring.',
  'The intended version appears when reopened.');
article('account-frozen','account','account','','troubleshooting#connection-errors',
  'My account is frozen','account frozen read only cannot edit suspended',
  'A platform administrator can temporarily restrict an individual account across all its studios.',
  'A frozen account can sign in and view permitted records. A suspended account cannot sign in. Only a Studio X OS platform administrator can lift these restrictions.',
  'Check the signed-in email address and preserve any unsaved work.|Use Contact support on the Studio X OS website to request a review. Never send your password or a sign-in code.',
  'When support confirms that access has been restored, sign in again and check the affected screen.');
article('account','account','account','','troubleshooting#connection-errors',
  'Check your signed-in account','login sign in account profile recovery',
  'The wrong signed-in account or studio can hide records.',
  'Open Account details and confirm the current identity. Never send a password or verification code to support.',
  'Check that this is your intended account.|Confirm the selected studio before opening the record again.',
  'The intended account and studio are active.');
article('setup','setup','setup','','getting-started#studio-setup',
  'Finish studio setup','setup onboarding required welcome workspace',
  'New studios may still have a setup step open.',
  'Check the current setup step. The owner can review the studio identity and defaults before finishing.',
  'Confirm the intended studio.|Review the displayed contact and document steps with the owner.',
  'The workspace opens after setup is complete.');
article('maintenance','account','account','','troubleshooting#connection-errors',
  'A workspace change is blocked','workspace busy maintenance previous operation expired retry temporarily unavailable',
  'A workspace operation may be in progress or need operator review.',
  'Keep your unsaved work. Check the current studio and the status of the original action before repeating anything.',
  'Note the exact error and time without private details.|If a safety block remains, request operator help. Do not bypass the block.',
  'The workspace is available and the original action has a known result.');

article('email-sending','quotes','quotations','quotations','quotations#review-share',
  'Email quote is unavailable','email quote sender Gmail disabled delivery setup sending',
  'A connected Gmail inbox is read-only. Outgoing email requires a separate sender.',
  'Check the sender status in Email quote. If outgoing mail is unavailable, you can still review the quote and use Share client link instead.',
  'In the phone editor, open Actions and choose Email quote.|If the sender is unavailable, have the owner review email settings. Confirm the recipient before sharing a link.',
  'The sender is ready or the intended recipient can open the reviewed link.',{roles:managers,full:true,write:true});
article('calendar-sync','calendar','calendar','calendar','calendar-shoot-day#calendar',
  'A calendar event did not sync','google calendar sync disabled all day event date',
  'The provider can be unavailable even when the studio copy is saved.',
  'Google Calendar sync requires Plus or Pro. Check the original event in Calendar before trying again. Do not create a second copy.',
  'Compare the event date and time in the studio and the connected calendar.|If the provider is unavailable or the dates disagree, ask support to review the sync.',
  'The intended event appears once on the correct day in both calendars.');
article('integration-pending','integrations','integrations','integrations','integrations-ai#readiness',
  'An integration is unavailable for this studio','integration pending unavailable independent studio',
  'An integration shown in a guide may not yet be enabled for an independent studio.',
  'Check the connections shown in Integrations. Only services available to your workspace can be connected.',
  'Confirm the current workspace.|If the service is missing, request confirmation of availability. Do not share provider credentials.',
  'The owner can confirm whether the service is available.',{roles:managers});
article('cover-file','settings','settings','settings','studio-settings#identity-documents',
  'Check an image before upload','upload document cover logo file size profile image jpeg png webp',
  'A file may exceed the limit for the selected field.',
  'Keep the original file. Check the file type and size before trying a copy.',
  'For a document cover use a JPEG, PNG or WebP image up to 8 MB.|Studio profile images accept those same formats up to 2 MB. Do not rename another format to bypass validation.',
  'The selected image appears in the preview.',{roles:managers});
article('activity','activity','activity-log','activity','offline-drafts-activity#activity',
  'Confirm a recent activity entry','activity history log recent entry',
  'Activity reflects recorded events and may not include every individual edit.',
  'Check the notification bell for recent events. Studio X Pro also includes Activity history.',
  'Check the date before opening an entry.|Review the associated record to confirm its current status.',
  'The record reflects the intended change.',{full:true});

article('invoice-conflict','invoices','invoices','invoices','invoices#draft',
  'An invoice changed while you were editing','invoice edit conflict changes not saved latest version overlap save',
  'A newer version was saved after the editor opened.',
  'Keep the editor open and choose Review latest invoice. Your changes have not been saved. Compare the latest version before saving again.',
  'If you see Reload and discard edits, first copy the changes you want to keep somewhere private. That button removes local edits.|Compare the latest amounts, dates and payment schedule. Reapply only the changes still needed, then choose Save invoice.',
  'Check for Saved to studio and confirm the intended changes are present on the same invoice.',{roles:managers,write:true});
article('calendar-connection','calendar','calendar','calendar','calendar-shoot-day#calendar',
  'Google Calendar could not connect','calendar busy sync already connected another studio disconnect changed',
  'A sync may still be running, the account may have changed, or the calendar may already belong to another workspace.',
  'Leave the existing connection intact while you check the calendar account. If a sync is running, wait for it to finish.',
  'Check which account is connected before trying again.|If a calendar is already connected to another studio, ask the owner to select a dedicated account. Never disconnect another studio’s calendar.',
  'The intended account appears in Calendar with its expected events.',{roles:managers});
article('payment-options','invoices','invoices','invoices','client-guide#payments-progress',
  'Client payment options are missing','payment methods currency unsupported unavailable INR test next instalment',
  'The invoice may be unissued, cancelled, in another currency, or missing payment details.',
  'Check the issued invoice and the instructions visible to the client. Online payment options require an eligible INR invoice.',
  'Check whether an invoice is still awaiting studio approval. Confirm the currency and payment details.|If this is a test checkout, check the next scheduled amount or full balance. A test checkout does not confirm a real payment.',
  'The intended client view shows the correct payment instructions or the studio has confirmed another method.');
article('payment-amount','invoices','invoices','invoices','payment-schedules#plan',
  'A scheduled amount or remaining balance changed','payment amount invalid exceeds remaining instalment changed paid full',
  'A recorded receipt or an updated schedule can change the amount due while the payment window is open.',
  'Close the payment window and check the current invoice before continuing. Do not pay again or manually change the payment status.',
  'Compare the remaining balance with the current schedule and recorded receipts.|If the balance is zero, no further payment is due. If the figures disagree, ask support to reconcile them.',
  'The invoice and schedule agree on the remaining amount.');
article('signin-check','account','account','','troubleshooting#connection-errors',
  'A sign-in request could not be verified','verification failed expired session account sign in password',
  'The original sign-in request may have expired or been interrupted.',
  'Preserve any unsaved work. Return to the official sign-in page and start a new request instead of reusing an expired link.',
  'Use the intended account and finish in the same browser.|Never send a sign-in link, password or code to support.',
  'The correct account and studio open without another verification error.');
article('authorization','account','account','','troubleshooting#connection-errors',
  'A provider did not authorize the connection','OAuth provider permission denied consent token invalid expired configuration',
  'A provider can decline access when consent expires or the requested connection is unavailable.',
  'Check which service requested access and whether you intended to connect it. Do not send private links, keys or codes.',
  'Confirm the intended account and destination.|If the provider reports an invalid app or permission request, stop and ask support to verify the configuration.',
  'The expected account appears connected in the intended service.',{gap:'Only the provider or an authorized operator can confirm the connection failure.'});
article('support-preview','account','account','','troubleshooting#connection-errors',
  'A support ticket preview expired','ticket preview expired submit refresh',
  'An older preview must be renewed before submission.',
  'Choose Refresh preview to keep your edits and review the ticket again.',
  'Check My tickets first if delivery was uncertain.|Review your edits, remove sensitive details, then select Submit ticket only if you still need help.',
  'A single ticket appears in My tickets.');
article('timeout','account','account','','troubleshooting#connection-errors',
  'A request timed out','timeout connection interrupted disconnected response unavailable network',
  'The response might have been interrupted after the action reached the studio.',
  'Keep your work and check the original record before repeating the action. A timeout alone cannot confirm whether it finished.',
  'Check your connection and compare the saved record with your changes.|If the outcome is unclear, contact support with the time and step. Do not repeat a payment or send a second message.',
  'The original action has a known result, with no duplicate records.');
article('cleanup-status','data','settings','settings data','troubleshooting#connection-errors',
  'A reset is waiting for upload cleanup','upload cleanup pending storage reset safety support required',
  'Cleanup can remain unfinished even after the studio records have been cleared.',
  'Do not start a second reset. Use Check reset status to see whether the original cleanup finished.',
  'Keep any backup and originals safe.|If a support reference appears, include that reference when asking for help. Do not send the backup or delete files manually.',
  'The existing reset reports completion with no cleanup pending.',{roles:['owner'],full:true,gap:'Managed storage cleanup requires a verified server result.'});

module.exports = entries;
