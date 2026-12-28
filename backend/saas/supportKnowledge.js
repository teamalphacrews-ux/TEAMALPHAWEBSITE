const { accessStatus } = require('./plans');
const { RELEASE } = require('./supportCore');
const { hasModule, hasFullAccess } = require('../utils/moduleAccess');
const catalog = require('./supportCatalog');
const errors = require('./supportErrors.json');

function visible(req, entry) {
  const { membership: m, workspace: w } = req.saas || {};
  if (!m || !w || !req.user || req.user.role !== 'admin' || (m.state && m.state !== 'active') ||
      !entry.versions.includes(RELEASE) || !entry.plans.includes(w.planId) || !entry.roles.includes(m.role)) return false;
  const status = accessStatus(w);
  if (status === 'suspended' || (entry.write && status === 'read_only')) return false;
  if (w.setupStep != null && (entry.workspaceOnly || !['setup','account'].includes(entry.module))) return false;
  if (entry.module === 'setup' && w.setupStep == null) return false;
  if (entry.full && !hasFullAccess(req.user)) return false;
  if (entry.restrictedShare && hasFullAccess(req.user) && m.role !== 'staff' && status !== 'read_only') return false;
  return entry.permissions.every(id => hasModule(req.user,id));
}

const topicLabels = {
  overview: 'Overview', account: 'Menu, account & help', settings: 'Settings', 'team-chat': 'Team chat',
  enquiries: 'Enquiries', contacts: 'Contacts', projects: 'Projects', tasks: 'Tasks', calendar: 'Calendar',
  'shoot-day': 'Shoot day', crew: 'Crew', quotes: 'Quotations', templates: 'Quote templates',
  'client-link': 'Client Smart Link', invoices: 'Invoices & payments', finance: 'Finance',
  production: 'Delivery', galleries: 'Galleries', team: 'Team & access', subscriptions: 'Plans & usage',
  notifications: 'Notifications', activity: 'Activity', support: 'Client support', email: 'Email',
  whatsapp: 'WhatsApp', integrations: 'Integrations', data: 'Data & backups', offline: 'Offline drafts', setup: 'Setup',
};
const modules = new Set(Object.keys(topicLabels));
// Operator guides inherit the audience of the first catalog guide in a module.
// A module therefore needs a visible catalog guide before it can be browsed.
function topics(req) {
  const allowed = new Set(catalog.filter(a => visible(req,a)).map(a => a.module));
  return Object.entries(topicLabels).filter(([id]) => allowed.has(id)).map(([id,label]) => ({id,label}));
}
function canReadGuide(req, id) {
  const guide = catalog.find(a=>a.id===id);
  return Boolean(guide && visible(req,guide));
}

const aliases = {quotation:'quote',proposal:'quote',quotations:'quote',quotes:'quote',send:'share',
  sending:'share',sharing:'share',customers:'client',customer:'client',bills:'invoice',bill:'invoice',
  payments:'payment',galleries:'gallery',invoices:'invoice',projects:'project',tasks:'task',leads:'enquiry',
  lead:'enquiry',inquiry:'enquiry',inquiries:'enquiry',bookings:'booking',enquiries:'enquiry',calender:'calendar',
  gst:'gstin',deposits:'deposit',photos:'photo',images:'photo',uploads:'upload',clients:'client',contacts:'contact',people:'member',members:'member',teammates:'teammate',files:'file',
  notifications:'notification',sounds:'sound',alerts:'alert',banners:'banner',themes:'theme',colours:'color',colors:'color',colour:'color',
  pages:'page',tiles:'tile',organise:'organize',organizing:'organize',organising:'organize',rearrange:'reorder',
  invitations:'invitation',invites:'invite',inviting:'invite',assigning:'assign',assigned:'assign',assignment:'assign',
  calls:'call',calling:'call',meetings:'meeting',messages:'message',events:'event',scheduling:'schedule',sessions:'session',
  instalments:'installment',instalment:'installment',installments:'installment',expenses:'expense',receipts:'receipt',
  preset:'template',presets:'template',darker:'dark',lighter:'light',prepare:'create',links:'link',tickets:'ticket',limits:'limit',seats:'seat',buttons:'button',options:'option',creating:'create',adding:'add',changing:'change',moving:'move'};
const skip = new Set('the and now but how who where why can cannot will my our me your please you help with does dont from some not this that about have when still what they says are their into for one there need want studio studioxos use using working work open could would should tell show take explain get getting way trying able make like did just also again'.split(' '));
function words(text) {
  const normalized = text.toLowerCase()
    .replace(/\bhelp(?= (?:button|option|panel|menu|articles)\b|[.?! ]*$)/g, 'support')
    .replace(/\b(?:csl|smartlink)\b/g, 'smart link')
    .replace(/\bfollow[ -]?ups?\b/g, 'followup')
    .replace(/\b(?:can[’']t|cannot|won[’']t|doesn[’']t|not) (?:open(?:ing)?|work(?:ing)?)\b/g, 'broken');
  const tokens = normalized.match(/\bai\b|[a-z]{3,}/g) || [];
  return [...new Set(tokens.filter(w=>!skip.has(w)).map(w=>Object.hasOwn(aliases,w)?aliases[w]:w))];
}
// One edit, including adjacent transpositions. Avoid fuzzy matches on short common terms.
function close(a,b) {
  if(Math.min(a.length,b.length)<4 || Math.abs(a.length-b.length)>1)return false;
  if(a.length<b.length)return close(b,a);
  let i=0;
  while(i<b.length && a[i]===b[i])i++;
  if(a.length>b.length)return a.slice(i+1)===b.slice(i);
  return a.slice(i+1)===b.slice(i+1) ||
    (a[i]===b[i+1] && a[i+1]===b[i] && a.slice(i+2)===b.slice(i+2));
}
// Generic actions are useful for ranking but cannot identify a workflow alone.
const weak = new Set(('add create new update edit change save share view check move set find record read select review ' +
  'cannot failed failing error unavailable missing broken problem issue stuck lost invalid name client page first ' +
  'team member default option button phone mobile desktop group details wedding request balance camera photo order').split(' '));
const index = entry => ({
  title: words(entry.title), tags: words(entry.symptoms + ' ' + entry.module),
  body: words([entry.answer,...entry.checks].join(' ')),
});
const indexed = new Map(catalog.map(entry => [entry,index(entry)]));

function score(entry,terms,context) {
  const {title,tags,body} = indexed.get(entry) || index(entry);
  let points=0, hits=0, subject=false;
  for (const term of terms) {
    const weight = title.includes(term)?6:tags.includes(term)?4:
      body.includes(term)?1:[...title,...tags].some(w=>close(w,term))?3:0;
    if(weight>1) {
      hits++;
      if(!weak.has(term)) subject=true;
    }
    points+=weak.has(term) ? weight/2 : weight;
  }
  const has = (...values) => values.some(value => terms.includes(value));
  const quoteShare = has('quote') && has('share');
  if(quoteShare && entry.module!=='quotes')return 0;
  const clientAction = has('client') && has('add','create','new','find') && entry.module==='contacts';
  const missingControl = has('missing','unavailable','hidden') && has('button','option','page') && entry.id==='permissions';
  if(!subject && !clientAction && !missingControl)return 0;
  if(has('password') && ['reset-status','cleanup-status'].includes(entry.id))return 0;
  if(entry.id==='recover-password' && has('password') && has('forgot','forgotten','change','reset','recover'))points+=12;
  if(entry.id==='support-preview' && !has('expired','preview','refresh'))return 0;
  if(hits===1 && terms.length>2 && !has('organize','sidebar','followup','gstin','installment','theme'))return 0;
  // Disambiguate neighboring workflows with shared titles and vocabulary.
  const receipt = has('payment','deposit','receipt','paid','received','advance');
  const recording = receipt && has('add','record','enter','log','receipt','received') && !has('ledger','schedule','pending','missing');
  if(entry.id==='booking-payment' && recording && !has('invoice') && (context!=='invoices' || has('booking')))points+=8;
  if(entry.id==='invoice-receipt' && (!receipt || has('booking')))return 0;
  if(entry.id==='invoice-receipt' && recording && (has('invoice') || context==='invoices'))points+=10;
  if(entry.id==='payment-details' && has('bank','upi','ifsc') && !has('pending','missing','broken'))points+=8;
  if(entry.id==='gallery-link' && has('stuck','failed','broken','processing','quota','limit','percent'))return 0;
  if(entry.id==='gallery-link' && has('gallery','photo') && has('upload','add','share'))points+=8;
  if(entry.id==='quote-to-invoice' && !has('accepted') && !(has('quote') && has('invoice')))return 0;
  if(entry.id==='quote-to-invoice' && has('quote') && has('invoice'))points+=10;
  if(entry.id==='create-quote' && has('quote') && has('new','add','create') && !has('invoice','template'))points+=6;
  if(entry.id==='calendar' && has('event','calendar') && has('check','view','find'))points+=6;
  if(entry.id==='email-sending' && has('quote') && has('email'))points+=14;
  if(entry.id==='client-link' && has('link') && has('broken','expired','invalid','denied'))points+=10;
  if(quoteShare && ['share-quote','quote-access'].includes(entry.id))points+=8;
  if(entry.id==='settings' && has('settings') && terms.length<=2)points+=4;
  if(entry.id==='appearance' && has('color') && !has('document','quote','invoice','accent'))points+=5;
  if(entry.id==='client-view' && has('smart') && !has('expired','broken','invalid','denied','cannot'))points+=8;
  if(entry.id==='whatsapp' && has('whatsapp')) {
    if (has('automatic','automate','automation','reminder','reminders','receipt','template','stop','delivery')) points+=20;
    else if (!has('quote')) points+=7;
  }
  if(entry.id==='team-chat' && has('meeting','conversation','direct') && !has('task','call','client'))points+=8;
  if(entry.id==='new-task' && has('task') && !has('chat','message','teammate','group','team','member') && has('assign','add','create','new'))points+=6;
  if(entry.id==='permissions' && has('missing','hidden','restricted') && has('button','option','page'))points+=7;
  return points+(entry.module===context?2:0);
}

function withCodes(a) {
  return {...a,codes: Object.keys(errors).filter(code=>errors[code]===a.id)};
}
async function lookup(req,id) {
  if (typeof id !== 'string') return null;
  const article = catalog.find(a=>a.id===id) ||
    (/^staff-[a-f\d]{24}-\d+$/.test(id) && (await require('./supportArticles').published(id)).find(a=>a.id===id));
  return article && visible(req,article)?withCodes(article):null;
}
// Keep everyday tasks discoverable in the first page of a large catalog.
// Never change catalog order itself: staff articles inherit per-module defaults.
const featured = ['organize-menu','appearance','alert-sounds','phone-dock','team-chat','chat-task','client-view',
  'create-enquiry','create-project','create-quote','share-quote','quote-to-invoice','payment-schedule',
  'new-event','publish-update','team-invite','ledger-entry','overview','permissions','support-ticket'];
const featuredRank = new Map(featured.map((id,i)=>[id,featured.length-i]));
async function search(req,{query='',code='',module,context,limit=5}={}) {
  const text = typeof query==='string'?query.slice(0,1000):'';
  const raw=text.trim().toUpperCase();
  const key = String(code || (Object.hasOwn(errors, raw) ? raw : text.match(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/i)?.[0]) || '').trim().toUpperCase();
  if (key) {
    if(!Object.hasOwn(errors,key) || !errors[key])return [];
    const match = await lookup(req, errors[key]);
    return match && (!module || module===match.module)?[match]:[];
  }
  const terms=words(text).slice(0,32);
  if(!terms.length && text.trim())return [];
  const entries = [...catalog,...await require('./supportArticles').published()]
    .filter(a=>(!module || a.module===module) && visible(req,a));
  return entries.map(a=>[a,terms.length?score(a,terms,context):1+(featuredRank.get(a.id)||0)])
    .filter(([,rank])=>rank>0).sort((a,b)=>b[1]-a[1])
    .slice(0,Math.max(1,Math.min(20,Number(limit)||5))).map(([a])=>withCodes(a));
}
// A model may only choose among these pre-filtered articles. It cannot expand its audience.
async function available(req,context) {
  // Stay within the selector's 50-guide budget, prioritizing this page and
  // common workflows before specialized code diagnostics.
  const priority = a => (a.module===context ? 100 : 0) + (featuredRank.get(a.id)||0);
  return [...catalog,...await require('./supportArticles').published()].filter(a=>visible(req,a))
    .sort((a,b)=>priority(b)-priority(a)).slice(0,50);
}
module.exports = { search, lookup, available, topics, modules, canReadGuide };
