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
  if (w.setupStep != null && !['setup','account'].includes(entry.module)) return false;
  if (entry.module === 'setup' && w.setupStep == null) return false;
  if (entry.full && !hasFullAccess(req.user)) return false;
  if (entry.restrictedShare && hasFullAccess(req.user) && m.role !== 'staff' && status !== 'read_only') return false;
  return entry.permissions.every(id => hasModule(req.user,id));
}

const aliases = {quotation:'quote',proposal:'quote',quotations:'quote',quotes:'quote',send:'share',
  sending:'share',sharing:'share',customers:'client',customer:'client',bills:'invoice',bill:'invoice',
  payments:'payment',galleries:'gallery',invoices:'invoice',projects:'project',tasks:'task',leads:'enquiry',
  lead:'enquiry',inquiry:'enquiry',bookings:'booking',enquiries:'enquiry',calender:'calendar'};
const skip = new Set('the and now but how who where why can cannot will my our me your please you help with does dont from some not this that about have when still what they says are their into for one there need want studio use working work open'.split(' '));
function words(text) {
  return [...new Set((text.toLowerCase().match(/[a-z]{3,}/g)||[]).filter(w=>!skip.has(w)).map(w=>Object.hasOwn(aliases,w)?aliases[w]:w))];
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
function score(entry,terms,context) {
  const title = words(entry.title);
  const tags = words(entry.symptoms + ' ' + entry.module);
  const body = words([entry.answer,...entry.checks].join(' '));
  let points=0, hits=0;
  for (const term of terms) {
    const weight = title.includes(term)?6:tags.includes(term)?4:
      [...title,...tags].some(w=>close(w,term))?3:body.includes(term)?1:0;
    if(weight>1) hits++;
    points+=weight;
  }
  if(!hits || (hits===1 && terms.length>2)) return 0;
  if(terms.every(t=>['missing','broken','error','failed','unavailable','issue','stuck','problem','lost','invalid'].includes(t)))return 0;
  if(terms.includes('quote') && terms.includes('share') && entry.module!=='quotes')return 0;
  if(terms.includes('quote') && terms.includes('email') && entry.id==='email-sending')points+=5;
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
async function search(req,{query='',code='',module,limit=5}={}) {
  const text = typeof query==='string'?query.slice(0,1000):'';
  const raw=text.trim().toUpperCase();
  const key = String(code || (Object.hasOwn(errors, raw) ? raw : text.match(/\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+\b/i)?.[0]) || '').trim().toUpperCase();
  if (key) {
    if(!Object.hasOwn(errors,key) || !errors[key])return [];
    const match = await lookup(req, errors[key]);
    return match?[match]:[];
  }
  const terms=words(text).slice(0,32);
  if(!terms.length && text.trim())return [];
  const entries = [...catalog,...await require('./supportArticles').published()].filter(a=>visible(req,a));
  return entries.map(a=>[a,terms.length?score(a,terms,module):Number(!module || a.module===module)])
    .filter(([,rank])=>rank>0).sort((a,b)=>b[1]-a[1])
    .slice(0,Math.max(1,Math.min(20,Number(limit)||5))).map(([a])=>withCodes(a));
}
// A model may only choose among these pre-filtered articles. It cannot expand its audience.
async function available(req) {
  return [...catalog,...await require('./supportArticles').published()].filter(a=>visible(req,a)).slice(0,50);
}
module.exports = { search, lookup, available };
