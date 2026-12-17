const express = require('express');
const { connection, Schema } = require('mongoose');
const { failure, validId } = require('./access');
const { RELEASE, redact, keys, SupportIssue, SupportAudit, respond } = require('./supportCore');
const catalog = require('./supportCatalog');

// Staff supply copy only. The release, route and maximum audience are inherited
// from a reviewed built-in article. Never allow staff to insert an arbitrary URL.
const baseline = new Map();
for (const entry of catalog) if (!baseline.has(entry.module)) baseline.set(entry.module,entry);
const modules = [...baseline.keys()];
const copy = new Schema({
  title: String, answer: String, checks:[String], source: String, release: String,
  revision: Number, author: String, reviewer: String, publisher: String,
}, { _id:false });
const schema = new Schema({
  module:{type:String,enum:modules,required:true,immutable:true},
  revision:{type:Number,default:1}, status:{type:String,enum:['draft','reviewed','published','withdrawn'],default:'draft'},
  current:copy, live:copy, previous:[copy],
}, {timestamps:true});
schema.index({'live.release':1});
const SupportArticle = connection.models.SaaSSupportArticle || connection.model('SaaSSupportArticle',schema);
function view(row) {
  const { title,answer,checks,source }=row.current;
  return {id:String(row._id),title,module:row.module,answer,checks,source,
    status:row.status,revision:row.revision,publishedRevision:row.live?.revision??null,
    canRollback:Boolean(row.live),updatedAt:row.updatedAt};
}

async function published(id) {
  if (connection.readyState!==1) return [];
  const filter={'live.release':RELEASE};
  if(id)filter._id=id.split('-')[1];
  const rows=await SupportArticle.find(filter).select('module live').lean();
  return rows.filter(row=>baseline.has(row.module)).map(row=>{
    const {title,answer,checks,source,revision} = row.live;
    return {...baseline.get(row.module),id:'staff-'+row._id+'-'+revision,title,answer,checks,source,
      symptoms:title,causes:'See the reviewed guidance for this case.',
      verification:'Check the expected result in the studio before repeating an action.'};
  });
}

async function suggestions() {
  const { PlatformTicket }=require('./platformSupport');
  // No ticket text, user identifiers or individual issue details reach the operator.
  const topics = {
    permission:'Missing controls and access', link:'Opening client links', upload:'Uploads and previews',
    payment:'Checking payment status', refresh:'Reviewing team seats', recovery:'Account recovery',
    guide:'Common questions', assessment:'Getting help',
  };
  const groups = await PlatformTicket.aggregate([
    {$match:{status:{$in:['resolved','closed']},issueId:{$type:'objectId'}}},
    {$project:{issueId:1,workspaceId:1,accountId:1}},
    {$lookup:{from:SupportIssue.collection.name,localField:'issueId',foreignField:'_id',
      pipeline:[{$project:{module:1,kind:{$ifNull:['$kind','guide']},accountId:1,workspaceId:1}}],as:'issue'}},
    {$unwind:'$issue'},
    {$match:{'issue.module':{$in:modules},'issue.kind':{$in:Object.keys(topics)},$expr:{$and:[
      {$eq:['$issue.workspaceId','$workspaceId']},{$eq:['$issue.accountId','$accountId']},
    ]}}},
    {$group:{_id:{module:'$issue.module',kind:'$issue.kind',workspace:'$workspaceId'},count:{$sum:1}}},
    {$group:{_id:{module:'$_id.module',kind:'$_id.kind'},studios:{$sum:1},count:{$sum:'$count'}}},
    {$match:{studios:{$gte:3}}},{$sort:{count:-1,_id:1}},
  ]);
  return groups.map(({_id:{module,kind},count})=>({
    module,count,title:topics[kind]+(kind==='guide'?' about ':' in ')+module.replace(/-/g,' '),
  }));
}

const stale=()=>failure(409,'The article changed. Refresh and review the current revision.');
const invalid=()=>failure(400,'Use plain text within the field limits. Leave out links and private details.');
function field(text,min,max){
  if(typeof text!=='string')throw invalid();
  text=text.trim();
  if(text.length<min || text.length>max || text!==redact(text) ||
    /[\r\n<>@]|(?:\b[\w-]+\.)+[a-z]{2,}\b|(?:^|\s)\/|(?:javascript|data):/i.test(text))throw invalid();
  return text;
}
function draft(body,actor){
  keys(body,['id','revision','title','answer','checks','source','module']);
  if(!modules.includes(body.module) || !Array.isArray(body.checks) || body.checks.length<1 || body.checks.length>5)throw invalid();
  return {title:field(body.title,5,120),answer:field(body.answer,10,1200),
    checks:body.checks.map(check=>field(check,3,240)),source:field(body.source,3,180),
    release:RELEASE,author:actor};
}

async function save(req,action){
  const actor=req.operator.actorId, body=req.body;
  const data=action==='draft'?draft(body,actor):null;
  if(!data)keys(body,['revision']);
  const id=data?body.id:req.params.id;
  if(data && id===undefined && body.revision===undefined) {
    return SupportArticle.create({module:body.module,current:data});
  }
  if(!validId(id)||!Number.isSafeInteger(body.revision))throw stale();
  const filter={_id:id,revision:body.revision};
  const row=await SupportArticle.findOne(filter).lean();
  if(!row || (data && row.module!==body.module))throw stale();
  const set={status:'draft'};
  const change={$set:set,$inc:{revision:1}};
  if(data)set.current=data;
  else if(action==='review' && row.status==='draft' && row.current.release===RELEASE){
    set.status='reviewed';
    set['current.reviewer']=actor;
  }else if(action==='publish' && row.status==='reviewed' && row.current.release===RELEASE){
    set.status='published';
    set.live={...row.current,publisher:actor,revision:row.revision+1};
    if(row.live)change.$push={previous:{$each:[row.live],$slice:-30}};
  }else if(action==='rollback' && row.live){
    const prior=row.previous.at(-1);
    if(prior && prior.release!==RELEASE)throw failure(409,'The earlier revision belongs to a different release.');
    if(prior){set.live=prior;change.$pop={previous:1};}
    else change.$unset={live:1};
    if(row.status==='published'){
      set.status=prior?'published':'withdrawn';
      if(prior)set.current=prior;
    }else set.status=row.status;
  }else throw stale();
  const result=await SupportArticle.findOneAndUpdate(filter,change,{new:true,runValidators:true});
  if(!result)throw stale();
  return result;
}

function operatorRouter(){
  const router=express.Router();
  router.use('/articles',(req,res,next)=>req.operator?.actorId?next():res.status(403).json({msg:'Platform access required.'}));
  function audited(action,handler){
    return respond(async req=>{
      const id=req.params.id??req.body?.id;
      const audit=await SupportAudit.create({actor:req.operator.actorId,action:'article.'+action,
        target:validId(id)?id:'articles',outcome:'started'});
      try{
        const result=await handler(req);
        audit.outcome='completed';
        if(result.article)audit.target=result.article.id;
        await audit.save();
        return result;
      }catch(error){
        audit.outcome='failed';
        await audit.save();
        throw error;
      }
    });
  }
  router.get('/articles',audited('list',async()=>{
    const rows=await SupportArticle.find().select('-previous').sort({updatedAt:-1}).lean();
    return {articles:rows.map(view),modules,suggestions:await suggestions()};
  }));
  router.post('/articles',audited('draft',async req=>({article:view(await save(req,'draft'))})));
  for(const action of ['review','publish','rollback']){
    router.post('/articles/:id/'+action,audited(action,async req=>({article:view(await save(req,action))})));
  }
  return router;
}
module.exports={SupportArticle,operatorRouter,published};
