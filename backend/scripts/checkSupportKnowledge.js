const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file=>fs.readFileSync(path.join(root,file),'utf8');
const ui = '../frontend/src/';
const nonErrors = new Set('ANTHROPIC_API_KEY ANTHROPIC_MODEL CLIENT_ID INSERT_ROWS MODULE_NOT_FOUND OPENAI_API_KEY OPENAI_MODEL OPENCLAW_GATEWAY_TOKEN OPENCLAW_GATEWAY_URL OPENCLAW_PRIVATE_GATEWAY_CONFIRMED REDIRECT_URI STUDIO_ACTIVITY USER_ENTERED WABB_API_KEY WABB_PHONE_NUMBER WABB_WORKSPACE_ID WHATSAPP_ACCESS_TOKEN WHATSAPP_APP_SECRET WHATSAPP_BUSINESS_ACCOUNT_ID WHATSAPP_GRAPH_VERSION WHATSAPP_PHONE_NUMBER_ID WHATSAPP_VERIFY_TOKEN'.split(' '));
// Known events, payload fields, successful states and provider settings. Keep
// this list case sensitive. A new spelling must be reviewed on release.
const ordinaryValues = new Set([
  // Direct Meta utility template aliases and Business app onboarding values.
  'studio_new_enquiry', 'studio_booking_welcome', 'studio_crew_assigned',
  'studio_edit_assigned', 'studio_event_brief', 'studio_enquiry_received',
  'studio_quote', 'studio_quote_review', 'studio_invoice',
  'studio_invoice_review', 'studio_payment_due', 'studio_payment_recorded',
  'studio_delivery', 'studio_album_review',
  'en_US', 'CLOUD_API', 'smb_app_state_sync', 'client_id', 'client_secret',
  'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING', 'WA_EMBEDDED_SIGNUP', 'whatsapp_business_app_onboarding',
  // Fields from the Meta authentication template button.
  'otp_type', 'COPY_CODE',
  // Reviewed private connector action names, not error codes.
  'check_connection','get_request_status','list_leads','get_lead','create_lead','update_lead',
  'convert_lead_to_project','list_contacts','get_contact','create_contact','update_contact',
  'list_projects','get_project','create_project','update_project','add_project_note','assign_project_crew',
  'list_tasks','create_task','update_task','list_crew','list_calendar_events','get_finance_overview',
  'list_quotes','get_quote','create_quote_draft','update_quote_draft','send_quote',
  'list_invoices','get_invoice','create_invoice_draft','update_invoice_draft','send_invoice',
  'a_position','OES_standard_derivatives','all_admins','api_verified','authorization_code','booking_created_at',
  'calendar_update','chat_cleared','chat_deleted','chat_seen','code_verifier','deliveries_only',
  'display_typing','event_id','form_post','google_sheet_id','hide_typing','in_progress',
  'invoice_date','join_chat','ledger_entry_date','mark_read','max_tokens','message_deleted_everyone',
  'message_delivered','message_edited','message_reaction_update','message_status_update','new_message',
  'not_started','output_text','owner_only','past_due','read_only','room_updated','select_account',
  'sheet_cell_updated','smb_message_echoes','ta_drive_backup','ta_gmail_oauth','ta_google_oauth',
  'typing_start','typing_stop','unread_count_update','wabb_api_ready','web_hook',
  'whatsapp_business_account','workspace_data_changed','ENOENT','manual','error','string',
]);
const codes = new Set(), spellings = new Map(), messages = new Map();
function record(value) {
  if(nonErrors.has(value)||ordinaryValues.has(value))return;
  const key=value.toUpperCase();
  codes.add(key);
  if(!spellings.has(key))spellings.set(key,new Set());
  spellings.get(key).add(value);
}
for(const dir of ['saas','controllers','middleware','routes','services','utils',ui]) {
  for(const file of fs.readdirSync(path.join(root,dir),{recursive:true}).sort()) {
    if(!/\.[jt]sx?$/.test(file) || /(?:\.test\.|__tests__|\.spec\.)/.test(file))continue;
    const text = read(path.join(dir,file));
    // Catch codes passed through constants/helpers, direct wire values, and
    // single-word provider errors in the social sign-in callback dictionary.
    for(const [,value] of text.matchAll(/['"]([A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+)['"]/g))record(value);
    for(const [,value] of text.matchAll(/\b(?:errorCode|code|reason|error|error_code)['"]?\s*(?::|===?|!==?|=)\s*\{?['"]([a-zA-Z][a-zA-Z0-9_-]*)['"]/g))record(value);
    if(file==='saas/socialAuthFlow.js'||file==='pages/ClientPaymentDialog.jsx'){
      const map=text.match(/const (?:messages|reasonText) = \{([\s\S]*?)\};/)?.[1];
      if(!map)throw Error('Review error dictionary '+file);
      for(const [,value] of map.matchAll(/^\s*([a-zA-Z][a-zA-Z0-9_-]*):\s*['"]/gm))record(value);
    }
    const ids = [...text.matchAll(/(?:\b(?:failure|fail|error)\(\s*(?:[45]\d\d\s*,\s*)?|\b(?:msg|error)\s*:\s*|(?:throw new Error|setError|toast\.error|alert)\(\s*)(['"])((?:\\.|(?!\1)[^\\\r\n])+)\1/g)]
      .map(m=>require('node:crypto').createHash('sha256').update(m[2]).digest('hex').slice(0,12));
    if(ids.length)messages.set(path.normalize(path.join(dir,file)),[...new Set(ids)].sort());
  }
}

const { pathToFileURL }=require('node:url');
const { RELEASE }=require('../saas/supportCore');
const { MODULE_IDS }=require('../utils/moduleAccess');
const catalog=require('../saas/supportCatalog');
const errors=require('../saas/supportErrors.json');
const sourceLabels={
  'components/common/SidebarOrganizer.jsx':['Organize menu','Organize sidebar','Sort all sections','Custom order','Save order','Studio default'],
  'components/common/SupportChat.jsx':['Still not working','Create support ticket'],
  'components/common/SupportPanel.jsx':['Ask StudioXOS','Help articles','My tickets'],
  'components/settings/WorkspacePreferences.jsx':['Day mode','Dark mode','Default mode','Bottom navigation','Show Projects','Show Finance','Start page','Reduce motion'],
  'components/settings/NotificationPreferences.jsx':['Notification sounds','Play test sound','Schedule quiet hours','Alert categories'],
  'components/settings/SettingsEditor.jsx':['Document identity','Document logo URL','Document typography'],
  'components/studio/StudioLeadForm.jsx':['Create enquiry'],
  'components/studio/StudioLeadDetails.jsx':['Save follow-up','Create project'],
  'components/calendar/EventForm.jsx':['Save event','Event title'],
  'components/integrations/AssistantConnections.jsx':['Generate draft','Copy draft'],
  'components/integrations/MuseConnection.jsx':['Set up Muse','Copy setup prompt','Create key','Check connection','Review email','Approve and send','Revoke key'],
  'pages/Calendar.jsx':['Connect Google','Schedule event'],
  'pages/Contacts.jsx':['New contact'],
  'pages/StudioProjects.jsx':['New project'],
  'pages/TaskDialogs.jsx':['Internal task title','Assigned crew member','Publish update to client'],
  'pages/Finance.jsx':['Record transaction'],
  'pages/QuotationRegister.jsx':['New quote'],
  'pages/QuoteTemplates.jsx':['New template','Use template','Save template'],
  'pages/Settings.jsx':['My workspace','Sound & notifications','Save changes'],
  'components/common/SupportTickets.jsx':['Refresh preview','Submit ticket'],
  'components/teamChat/ChatControls.jsx':['Direct message','Project chat','Assign team','Schedule meeting','Search messages','Media & files','Starred'],
  'components/teamChat/Composer.jsx':['Add emoji','Voice message','Create meeting','Assign task','Share location'],
  'components/teamChat/ChatDialogs.jsx':['Save assignments'],
  'components/teamChat/Meeting.jsx':['Whole group','One person','Add to calendar'],
  'components/teamChat/Calls.jsx':['Voice call','Video call','Group voice call','Group video call'],
  'components/teamChat/AlertSoundsDialog.jsx':['Turn on sounds','Test sound'],
  'pages/InvoiceWorkspace.jsx':['Review latest invoice','Reload and discard edits','Save invoice','Edit design','Edit document design','Show studio logo','Use installments'],
  'pages/Quotations.jsx':['Save to studio','Actions','Create draft invoice','Edit design','Edit document design','Share quote link','Preview','Share link','Smart client link','Copy link','Share via WhatsApp','Open smart client link'],
  'components/settings/StudioStartFresh.jsx':['Check reset status'],
  'components/overview/CommercialWorkdesk.jsx':['View options'],
  'components/operations/documentGuidance.js':['Approve & issue'],
};
const document='../docs/SUPPORT_KNOWLEDGE.md';
function check(condition,message){ if(!condition)throw Error(message); }
async function run() {
  const { DOC_GUIDES }=await import(pathToFileURL(path.join(root,ui,'saas/productDocsContent.js')));
  const guides=new Map(DOC_GUIDES.flatMap(g=>g.sections.map(s=>['/docs/'+g.slug+'#'+s.id,[s.title,...(s.steps||[]).map(step=>step.title)].join(' → ')])));
  const app=read(ui+'App.jsx');
  const protectedRoutes=app.slice(app.indexOf('<Route path="/admin/setup"'));
  const routes=[...protectedRoutes.matchAll(/<Route\s+path=["']([^"']+)["']/g)].map(m=>m[1])
    .filter(value=>value.startsWith('/admin')||!value.startsWith('/')).map(v=>v.startsWith('/')?v:'/admin/'+v).sort();
  const navigation=read(ui+'admin/components/common/workspaceNavigation.js');
  const labels=new Map([...navigation.matchAll(/name:\s*['"]([^'"]+)['"],\s*path:\s*['"](\/admin[^'"]*)['"]/g)].map(m=>[m[2],m[1]]));
  check(routes.length>=25 && labels.size>=16 && app.includes('path="/docs/:slug"'),'Review member route and label extraction.');
  for(const [file,controls] of Object.entries(sourceLabels)){
    const page=read(ui+'admin/'+file);
    for(const label of controls)check(page.includes(label),'Review renamed control '+label+' in '+file);
  }
  for(const id of MODULE_IDS)check(catalog.some(a=>a.permissions.includes(id)),'No module coverage for '+id);
  check(new Set(catalog.map(a=>a.id)).size===catalog.length,'Duplicate article ID');
  for(const entry of catalog){
    check(guides.has(entry.source),'Review guide reference '+entry.source);
    check(routes.includes(entry.path),'Review route '+entry.path);
    check(entry.versions.includes(RELEASE),'Review article for release '+RELEASE+' '+entry.id);
    check(entry.permissions.every(p=>MODULE_IDS.includes(p)),'Unknown permission '+entry.id);
    check(['symptoms','causes','answer','checks','verification','escalation','plans','roles'].every(k=>entry[k]?.length),'Incomplete article '+entry.id);
  }
  for(const code of codes)check(Object.hasOwn(errors,code),'Unmapped error '+code+'. Add a reviewed article ID or an explicit null gap to saas/supportErrors.json.');
  for(const [code,id] of Object.entries(errors)){
    check(codes.has(code),'Check removed error '+code);
    check(id===null||catalog.some(a=>a.id===id),'Unknown error mapping '+code);
  }
  const rules={
    'routes/quoteWorkflowRoutes.js':['120 characters','Validity must be 1–365 days.'],
    'routes/documentCoverRoutes.js':['Cover images must be no larger than 8 MB.'],
    'routes/studioProfileRoutes.js':['Choose an image no larger than 2 MB.'],
  };
  for(const [file,literals] of Object.entries(rules)){
    const source=read(file);
    for(const value of literals)check(source.includes(value),'Review changed validation in '+file);
  }
  const alias={'/admin/clients':'contacts','/admin/gallery/*':'gallery-stalled','/admin/projects':'projects',
    '/admin/templates':'templates','/admin/workspace':'subscriptions'};
  const mapped=routes.map(route=>{
    const articles=catalog.filter(a=>a.path===route.split('/:')[0].replace(/\/new$/,'')).map(a=>a.id);
    if(alias[route])articles.push(alias[route]);
    return [route,labels.get(route)||'—',articles.join(', ')||'Gap requiring review'].join(' | ');
  });
  const gapNotes={
    CANCELLED:'Generic cancellation. During social sign-in restart the flow only if intended. For other actions verify their status.',
    EXPIRED:'An expired sign-in request and an expired client link need different recovery. Confirm the affected screen.',
    UNAVAILABLE:'No service is identified by this value alone. Check the affected screen and exact message.',
    ACCOUNT_TENANT_BLOCKED:'Operator review required. Account cleanup status is private.',
    HOSTED_UPLOAD_CLEANUP_UNCONFIGURED:'Hosted cleanup needs operator configuration.',
    LEGACY_HOSTED_UPLOADS_UNSCOPED:'Cannot verify legacy hosted upload ownership.',
    LEGACY_LOCAL_UPLOADS_UNSCOPED:'Cannot verify legacy local file ownership.',
    LEGACY_UPLOAD_ORPHANS_UNATTRIBUTABLE:'No safe studio attribution for orphaned files.',
    LIMIT_FILE_SIZE:'Limit depends on upload type. See cover-file for images. Never infer the type from this code alone.',
    VAULT_CONFIGURATION:'Operator configuration required. Never ask members for secrets.',
  };
  for(const [code,id] of Object.entries(errors))check(id||gapNotes[code],'Document the missing guidance for '+code);
  const lines=[
    '# Studio X OS support coverage','',
    'Generated by backend/scripts/checkSupportKnowledge.js for release '+RELEASE+'. Review changes before using --write to update this file.',
    'From backend, run node scripts/checkSupportKnowledge.js before release. Run node --test tests/saas-support-knowledge.test.js with STUDIO_AUDIT_MONGOD set to a disposable local MongoDB executable for the publishing tests.',
    '',
    '## Scope and review','',
    'Only reviewed guidance and the current published staff revision enter search. Product references come from frontend/src/saas/productDocsContent.js, App.jsx, workspaceNavigation.js and the page controls below. Authorization follows saas/access.js, saas/plans.js and utils/moduleAccess.js. No verified active incident feed is assumed.',
    '',
    'Historical repairs in docs/LIVE_REPAIR_NOTES.md inform the email-sending and calendar-sync entries. The candidate notes do not establish live incident status. The product controls and current validation rules take precedence. Commercial deployment context comes from docs/PRODUCTION_RELEASE.md.',
    '',
    'Draft, review and publish in the platform article desk. Article copy inherits a reviewed route, audience and release. Saving a draft leaves the published article unchanged. Rollback restores the previous publication or withdraws the first one. Up to 30 prior publications are kept per article. Review new releases before migrating guidance. Suggestions require resolved or closed cases in the same module and issue category across at least three studios. Ticket text never becomes guidance.',
    '',
    'The release check compares static member routes, navigation labels, linked guide headings, selected page controls, literal error codes and message fingerprints. Dynamic messages and provider-specific responses remain gaps. Review them manually. Never infer transaction, quota, availability or recovery state from an article.',
    '',
    '## Workspace coverage','',
    'Route | Navigation label | Related articles','---|---|---', ...mapped,
    '',
    '## Reference and audience matrix','',
    'Article | Module | Required permissions | Roles | Access | Guide and section',
    '---|---|---|---|---|---',
    ...catalog.map(a=>[a.id,a.module,a.permissions.join(' + ')||'Current account',a.roles.join(', '),
      [a.full?'Full':'',a.restrictedShare?'Cannot share':'',a.write?'Writable':'',a.workspaceOnly?'After setup':'',a.plans.length<3?a.plans.join(' / '):'',a.gap||''].filter(Boolean).join(' · ')||'Read',
      a.source+' · '+guides.get(a.source)].join(' | ')),
    '',
    '## Interface controls','',
    ...Object.entries(sourceLabels).map(([file,list])=>'- '+file+' — '+list.join(', ')),
    '',
    '## Validation references','',
    ...Object.entries(rules).map(([file,literals])=>'- '+file+' — '+literals.join(' · ')),
    '',
    '## Error code coverage','',
    'A mapping gives the first safe diagnostic step. It does not establish the cause. A gap requires review or support escalation.',
    '',
    'Codes are matched without regard to case. Exact source spellings are tracked so renames also trigger review.',
    '',
    'Observed value | Lookup key | Article','---|---|---',...Object.entries(errors).map(([code,id])=>[...spellings.get(code)].sort().join(', ')+' | '+code+' | '+(id||'Gap — '+gapNotes[code])),
    '',
    '## Uncoded message gaps','',
    'This conservative inventory identifies literal response and validation text by source file and first 12 hex digits of its SHA-256 fingerprint. It includes possible false positives. These messages do not have a reliable one-to-one code mapping. Route unknown cases to support rather than guessing from text.',
    '',
    'File | Message fingerprints requiring review','---|---',
    ...[...messages].map(([file,ids])=>file+' | '+ids.join(', ')), '',
  ];
  const next=lines.join('\n');
  if(process.argv.includes('--write'))fs.writeFileSync(path.join(root,document),next);
  else check(read(document)===next,'Support coverage changed. Review routes, labels, errors and visibility, then run with --write and inspect docs/SUPPORT_KNOWLEDGE.md.');
  console.log('Reviewed '+catalog.length+' articles, '+routes.length+' routes and '+codes.size+' code candidates. '+Object.values(errors).filter(v=>!v).length+' explicit code gaps.');
}
run().catch(error=>{console.error(error.message);process.exitCode=1;});
