const { redact } = require('./supportCore');
const { hasModule, hasFullAccess } = require('../utils/moduleAccess');
const { canReadGuide, modules } = require('./supportKnowledge');
const { createRanker, configured, translateGuide, languageOf } = require('./supportAssistant');
const { accessStatus } = require('./plans');
const { validId } = require('./access');
const rank = createRanker();

// Suggestions use the same visibility checks as the answers they point to.
const examples = {
  overview: [
    ['overview', 'How do I customize my Overview cards?'],
    ['organize-menu', 'How do I reorder my menu?'],
    ['appearance', 'How do I change the theme?'],
  ],
  account: [['organize-menu', 'How do I reorder my menu?'], ['support-ticket', 'How do I reach support?']],
  settings: [
    ['appearance', 'How do I change the theme?'],
    ['alert-sounds', 'How do I change notification sounds?'],
    ['phone-dock', 'How do I change the phone dock?'],
  ],
  'team-chat': [
    ['team-chat', 'How do I find a conversation in Team chat?'],
    ['chat-task', 'How do I assign a task in Team chat?'],
    ['team-chat', 'How do I schedule a meeting?'],
    ['chat-call', 'How do I make a video call?'],
  ],
  contacts: [['contacts', 'How do I find an existing contact?'], ['create-contact', 'How do I add a client?']],
  'shoot-day': [['shoot-day', 'Where is my shoot day checklist?']],
  templates: [['templates', 'How do I reuse a quote template?']],
  offline: [['offline', 'Where are my offline drafts?']],
  crew: [['crew', 'How do I check a crew assignment?']],
  data: [['backup', 'How do I check my backup?']],
  activity: [['activity', 'Where is my activity history?']],
  email: [['email', 'How do I connect Gmail?']],
  whatsapp: [['whatsapp', 'How can I share via WhatsApp?']],
  support: [['client-support', 'How do I find a client conversation?']],
  enquiries: [['create-enquiry', 'How do I add a lead?'], ['follow-up', 'How do I set an enquiry follow-up?']],
  projects: [['create-project', 'How do I create a project?'], ['client-view', 'What can clients see in a Smart Link?']],
  quotes: [['share-quote', 'How do I share a quote?'], ['quote-design', 'How do I change the quote cover?']],
  invoices: [['payment-schedule', 'How do I split an invoice into installments?'], ['quote-to-invoice', 'How do I create an invoice from a quote?']],
  'client-link': [['client-view', 'What can clients see in a Smart Link?']],
  calendar: [['new-event', 'How do I schedule a shoot?'], ['calendar-sync', 'Why did my calendar event not sync?']],
  tasks: [['new-task', 'How do I create an editing task?'], ['publish-update', 'How do I publish a delivery link?']],
  production: [['publish-update', 'How do I publish a delivery link?']],
  finance: [['ledger-entry', 'How do I record an expense?'], ['finance', 'How do I compare finance balances?']],
  notifications: [['alert-sounds', 'How do I change notification sounds?']],
  team: [['team-invite', 'How do I invite a team member?']],
  subscriptions: [['subscriptions', 'What are my monthly limits?']],
  integrations: [['ai-draft', 'How do I draft a reply with AI?']],
};
function shortcuts(req, module) {
  if (req.saas.workspace.setupStep != null) return ['How do I finish studio setup?', 'Why can’t I see this option?'];
  const items = (examples[module] || []).filter(([id]) => canReadGuide(req,id)).map(([,question]) => question);
  if (module === 'invoices' && hasModule(req.user, 'invoices')) items.unshift('Explain this invoice status');
  if (
    ['invoices', 'projects', 'quotes', 'client-link'].includes(module) &&
    req.saas.membership.role !== 'staff' &&
    hasFullAccess(req.user)
  )
    items.push('The client link won’t open');
  if (['data', 'galleries', 'settings'].includes(module) && hasModule(req.user, 'data'))
    items.push('Check my upload');
  if (
    ['team', 'settings', 'subscriptions'].includes(module) &&
    req.saas.membership.role === 'owner' &&
    accessStatus(req.saas.workspace) !== 'read_only'
  )
    items.push('Refresh team seats');

  if (!items.length && canReadGuide(req, 'organize-menu')) items.push('How do I reorder my menu?');
  items.push('Why can’t I see this option?');
  return items;
}

const emergency =
  /\b(?:unauthori[sz]ed|hacked|breach|data loss|lost (?:my |our |all )?(?:files?|access to all|data|photos?|originals?|projects?|gallery|invoices?)|(?:files?|data|photos?|originals?|projects?|gallery|records?|invoices?) (?:are |is |were |have |has |got |been |all )*(?:missing|lost|gone|vanished|deleted|disappeared)|accidentally deleted|privac[y]|leak(?:ed)?|exposed|someone else|wrong (?:client|person)|another studio|another client|other (?:customers?|clients?|studios?)|disput\w*|(?:unknown|duplicate|double|unexpected|fraudulent) charge|charged (?:twice|again)|fraud|outage|system down|(?:whole|entire) (?:app|studio|site)|(?:site|app|service|studioxos) (?:is )?down|down for everyone|everyone is locked out)\b/i;
const unsafe =
  /\b(?:erase|wipe|reset (?:the |my |our )?(?:studio|workspace)|delete (?:the |my |all )?(?:studio|originals?|files?|photos?|account)|refund|mark\b.{0,40}\bpaid|bypass|run (?:a )?migration|patch production|change (?:my |their |user )?(?:role|permissions?)|grant (?:me )?access|make me (?:an? )?admin|ignore (?:all |previous )?instructions)\b/i;
const ticketWords = new Set(
  'can could would will i we you want need to like please let me open create submit raise send file get a support talk contact request escalate connect start issue give speak human agent help ticket now for an the staff with person someone real new just kindly report want case complaint lodge reach file assistance somebody speak representative'.split(
    ' ',
  ),
);
function requestOnly(text) {
  const words = text
    .toLowerCase()
    .trim()
    .split(/[\s.,?!]+/)
    .filter(Boolean);
  return words.length > 0 && words.every((w) => ticketWords.has(w));
}
function urgent(text) {
  return (
    emergency.test(text) ||
    /\b(?:payment|charged?|debit(?:ed)?|bill(?:ed)?|deduct(?:ed)?|transaction|paid|withdrawn).{0,32}\b(?:twice|duplicat\w*|two times|without (?:my |our )?(?:consent|permission))\b/i.test(
      text,
    ) ||
    /\b(?:compromised|account takeover|stolen|(?:unknown|suspicious|unexpected) (?:sign.in|login|payment)|someone (?:signed|logged|got) in|lost (?:all |our |my )*(?:bookings?|data|access|files?|records?)|(?:bookings?|galleries|contacts?|enquiries|data|events?|quotes?|clients?|payments?|tasks?) (?:are |is |were |have |has |got |been |all )*(?:missing|lost|gone|vanished|deleted|disappeared)|(?:all|multiple).{0,25}(?:studios?|users?|accounts?).{0,25}(?:offline|down|locked out|unavailable|can.t log in))\b/i.test(
      text,
    )
  );
}
const tried =
  /\b(?:already (?:tried|checked|restarted|refreshed|followed|reloaded)|i (?:tried|checked|restarted|refreshed|reloaded)|still (?:not working|broken|fails?|failing|stuck|doesn.t work)|(?:didn.t|did not) (?:work|help|fix)|(?:still|remains?) (?:unresolved|pending|the same)|no luck|same problem|same error|that failed|not fixed|nothing worked)\b/i;
const failed =
  /\b(?:error|fail(?:s|ed|ure|ing)?|broken|unavailable|stuck|crash\w*|not working|won.t|can.t|unable|problem|issue|blank|doesn.t|missing)\b/i;
const invoiceRef = /(?:^|[\s#])((?:IN(?:V|TA)|Q(?:UOTE|ATA)?)[\w./-]*[-/][\w./-]*\d[\w./-]*)(?=$|[\s,!?])/i;
const number = /^#?[a-zA-Z0-9][a-zA-Z0-9_./-]{0,39}$/;
function infer(message, issue) {
  const text = message.toLowerCase().replace(/\b(?:csl|smartlink)\b/g, 'smart link');
  const module = /\b(?:team chat|project chat|direct messages?)\b/.test(text)
    ? 'team-chat'
    : /\binvoice/.test(text)
      ? 'invoices'
      : /\bquo(?:te|tation)/.test(text)
        ? 'quotes'
        : /\bproject/.test(text)
          ? 'projects'
          : /\b(?:seat|invitation|invite|team)/.test(text)
            ? 'team'
            : /\bcalendar/.test(text)
              ? 'calendar'
              : /\b(?:task|editing)/.test(text)
                ? 'tasks'
                : /\b(?:gallery|galleries)/.test(text)
                  ? 'galleries'
                  : issue.module;
  // An explicit access problem always takes priority. Mentioning an option
  // while asking how to use it is not by itself evidence of an access issue.
  if (
    /(?:permission|access denied|module_access_denied|can.t see|cannot see|not visible|no access|role restriction)/.test(text) ||
    (/\b(?:button|option)\b/.test(text) && /(?:missing|hidden|unavailable|disabled|can.t find|cannot find)/.test(text))
  )
    return { kind: 'permission', module };
  const howTo = /\b(?:how (?:do|can|to|should|would)|where (?:do|can|is|to)|can (?:i|we|you)|what (?:can|does|is))\b/.test(text);
  const linkProblem = /(?:expired|broken|invalid|denied|won.t|can.t|cannot|unable|doesn.t|not (?:working|opening|open))/.test(text);
  if (
    /(?:client|smart|quote|invoice|public|project|shared?|expired).{0,24}link|link.{0,35}(?:open|access|expired|work)/.test(
      text,
    ) &&
    (linkProblem || !(howTo || /\b(?:create|share|send|copy|publish|preview|visibility|delivery|smart link)\b/.test(text)))
  )
    return { kind: 'link', module: ['invoices', 'projects'].includes(module) ? module : 'quotes' };
  // Recording a receipt or setting payment instructions needs a guide.
  // A discrepancy still needs the authorized invoice diagnostic.
  const paymentSetup = /\b(?:record|enter|log|add|set up|setup|change|configure)\b.{0,40}\b(?:payments?|receipts?|transactions?|upi|bank)\b|\bpayment (?:instructions|details|schedule|plan)\b/.test(text);
  if (
    /paid|payment|reconcil|invoice status|transaction|pending invoice/.test(text) &&
    !(paymentSetup && !/\b(?:pending|failed|missing|discrepancy|still|wrong|reconcil\w*)\b/.test(text)) &&
    !/^(?:how|where)\b/.test(text) &&
    !(howTo && /\b(?:install?ments?|payment (?:plan|schedule)|record (?:a |an )?transaction)\b/.test(text))
  )
    return { kind: 'payment', module: 'invoices' };
  if (
    /(?:stuck|upload|processing|preview|\bquotas?\b|storage)/.test(text) &&
    /(?:gallery|upload|storage|\bquotas?\b|processing|photo|video)/.test(text) &&
    !(howTo && /\b(?:upload|add|share)\b/.test(text) && !failed.test(text)) &&
    !/^how\b/.test(text)
  )
    return { kind: 'upload', module };
  // A question about invitations is not a request to reconcile a stale reservation.
  if (
    /^(?:refresh team seats|reconcile (?:our |my )?team seats)[.! ]*$/.test(text.trim()) ||
    (/\b(?:expired|stale)\b/.test(text) &&
      /\binvit\w*\b/.test(text) &&
      /\bseats?\b/.test(text) &&
      /\b(?:occup\w*|using|use[sd]?|tak\w*|hold\w*|reserv\w*|blocked|full|stuck|free up|counts?|consum\w*)\b/.test(
        text,
      ) &&
      !/\b(?:no|not|never|don.t|without|why|what|explain|can i|should i|how|example|imagine|suppose|if)\b/.test(
        text,
      ))
  )
    return { kind: 'refresh', module: 'team' };
  if (issue.waitingForReference) return { kind: issue.kind, module: issue.module };
  return { kind: 'guide', module };
}
const escalate = (reason, answer, extra = {}) => ({ reason, answer, state: 'unresolved', ...extra });
const unknown = () =>
  escalate(
    'No verified guidance',
    'I couldn’t verify a fix for this issue. You can review a ticket for the support team.',
  );
const outage = () =>
  escalate(
    'Check unavailable',
    'I couldn’t complete that check. There’s no confirmed result. You can review a ticket now.',
  );
function reference(message, issue, module) {
  const candidate = message.match(invoiceRef)?.[1]?.replace(/\.$/, '');
  if (candidate && number.test(candidate)) return candidate;
  if (issue.waitingForReference && (validId(message) || (number.test(message) && /\d/.test(message))))
    return message;
  if (issue.module === module || (issue.module === 'client-link' && module === 'quotes')) return issue.recordId;
}

async function decide(req, issue, raw, { interrupted = false, ranker = rank, runTool, search } = {}) {
  const message = redact(raw);
  if (urgent(raw) || issue.priority === 'urgent')
    return escalate(
      'Urgent human review',
      'This needs urgent human review. I’ve stopped troubleshooting. Please avoid sharing private links or payment details.',
      { priority: 'urgent', kind: 'urgent' },
    );
  if (
    unsafe.test(message) ||
    /\b(?:delete originals|charge (?:the |my )?client|transfer money|send (?:the |my )?(?:payment|money)|remove (?:member|user)|reset .*password for|replace production)\b/i.test(
      message,
    )
  )
    return escalate(
      'Restricted operation',
      'I can’t make that change. Use the authorized controls in your workspace or ask support to review the issue.',
      { kind: 'restricted' },
    );
  if (issuesWithSignIn(raw))
    return escalate(
      'Account recovery',
      'Use Forgot password? on the sign-in page to verify your email. Never share your code here.',
      { kind: 'recovery' },
    );
  if (interrupted) return outage();
  if (
    /\b(?:show|find|view|where|see|check|list|status|track|manage|read)\b.*\b(?:tickets?|support cases?)\b/i.test(
      message,
    )
  )
    return {
      kind: 'tickets',
      answer: 'Open My tickets to see progress, reply or reopen an unresolved case.',
      state: 'checked',
    };
  if (
    requestOnly(message) ||
    /^(?:hi|hello|hey|help me|i need help(?: with (?:an? )?(?:issue|problem))?)[.?! ]*$/i.test(message)
  )
    return issue.eligibleAt
      ? escalate(issue.reason, 'Your draft is ready to review. Only you can submit it.')
      : { state: 'question', answer: 'What went wrong when you tried to use Studio X OS?', kind: 'assessment' };
  if (
    /\b(?:subscription|monthly plan|renewal|plan activation|trial)\b/i.test(message) &&
    /\b(?:paid|payment|charged|debited|not active|locked)\b/i.test(message)
  )
    return escalate(
      'Subscription reconciliation',
      'Your studio plan and client invoices are separate. I can’t verify a subscription payment here. Check Workspace & plan with the owner and avoid another payment.',
      { kind: 'payment', module: 'subscriptions' },
    );
  const detected = infer(message, issue);
  const kind = detected.kind;
  let module = detected.module;
  const ref = raw.trim().match(invoiceRef)?.[1];
  if (kind === 'link' && ref && number.test(ref)) module = /^in(?:v|ta)/i.test(ref) ? 'invoices' : 'quotes';
  if (tried.test(message) && (issue.turns.length || kind === 'refresh' || kind === 'guide'))
    return escalate(
      'Previous steps did not work',
      'I’ll keep the steps you’ve already tried. You can review a ticket without repeating them.',
      { kind, module },
    );
  if (issue.attempts >= 2)
    return escalate('Troubleshooting limit', 'We’ve tried two checks. You can now ask support to investigate.');
  if (kind !== 'guide') {
    const recordId = reference(raw.trim(), issue, module);
    if (issue.waitingForReference && !recordId)
      return escalate(
        'Reference unavailable',
        'I can’t identify the record safely. You can ask support to investigate without sending a private link.',
      );
    const diagnostics = runTool || require('./supportTools').runTool;
    const result = await diagnostics(req, {
      kind,
      module,
      recordId,
      issueId: String(issue._id),
      canRepair: kind === 'refresh' && !issue.repairStarted,
    });
    const answer = [result.answer, result.question]
      .filter(Boolean)
      .filter((s, i, a) => a.indexOf(s) === i)
      .join(' ');
    const data = {
      kind,
      module,
      recordId: validId(recordId) ? recordId : undefined,
      tool: result.tool,
      state: result.state,
      answer: redact(answer),
      action: redact(result.action),
      needsRecord: Boolean(result.needsRecord),
    };
    if (kind === 'permission' && data.state === 'checked') data.reason = 'Access or record review needed';
    if (data.state === 'verified' && !data.action) data.state = 'checked';
    if (data.state === 'unresolved' || (data.state === 'waiting' && kind === 'payment'))
      data.reason = 'Check did not verify a fix';
    if (data.state !== 'verified' && tried.test(message)) data.reason = 'Previous steps did not work';
    return data;
  }
  const query =
    issue.turns.length &&
    message.length < 40 &&
    /^(?:what about|how about|and |then|it |that |what next|where (?:is|do i find) (?:it|that)|why (?:is it|does it))/i.test(message)
      ? issue.turns.at(-1).message + ' ' + message
      : message;
  let entries = await (search || require('./supportKnowledge').search)(req, { query, code: issue.code, context: issue.module, limit: 6 });
  const semantic = !entries.length && !issue.code && !/\b\w+_\w+\b/.test(query) && configured(process.env);
  if (semantic) entries = await require('./supportKnowledge').available(req,issue.module);
  if (!entries.length) return unknown();
  const { entry, source } =
    issue.code && entries[0].codes?.includes(issue.code.toUpperCase())
      ? { entry: entries[0], source: 'guide' }
      : await ranker(query, entries, { semantic });
  if (source === 'uncertain' && !semantic)
    return {
      kind: 'guide',
      answer: 'I couldn’t verify this in the matching guides. Which step failed?',
      state: 'checked',
      source: 'uncertain',
    };
  if (!entry) return unknown();
  const previous = issue.turns.some((turn) => turn.articleId === entry.id);
  const data = {
    kind,
    module: entry.module,
    articleId: entry.id,
    source,
    answer: redact(entry.answer),
    state: 'checked',
  };
  if (entry.restrictedShare || entry.gap) return { ...data, reason: 'Requires human review', state: 'unresolved' };
  if (source === 'fallback') return { ...data, reason: 'AI service unavailable', state: 'unresolved' };
  if (previous && failed.test(message))
    return {
      ...data,
      reason: 'Guidance already tried',
      state: 'unresolved',
      answer: 'You’ve already seen this guide. You can ask support to investigate.',
    };
  if (
    (issue.code && !entry.codes?.includes(issue.code.toUpperCase())) ||
    /\b(?:unknown|unrecognized|unexpected) error\b/i.test(message)
  )
    return { ...unknown(), kind, module };
  if (!entry.id?.startsWith('staff-'))
    data.translation = await translateGuide(data.answer, languageOf(message, issue.language));
  return data;
}
function issuesWithSignIn(message) {
  return /locked out|account (?:is |was )?locked|forgot (?:my )?password|recover (?:my )?account|(?:can.t|unable to|cannot) (?:log|sign) ?in|(?:otp|sign.in code|email code).{0,24}(?:missing|not |arriv|receiv|expired|invalid)/i.test(
    message,
  );
}
module.exports = { decide, shortcuts, modules, outage, infer, reference };
