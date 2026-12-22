import { PlanLock } from "../../../saas/PlanLock";
import { hasFeature } from "../../../saas/planAccess.js";
import { newRecordCreationKey } from "../../../utils/recordCreationKey.js";
import { useAuth } from '../../../context/AuthContext';
import { canWriteWorkspaceModule } from '../../../utils/workspaceActions';
import { hasModuleAccess, hasFullModuleAccess } from '../../../utils/moduleAccess';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import StudioButton from '../common/StudioButton';
import StudioSelect from '../common/StudioSelect';
import {useState,useRef} from 'react';
import {Link} from 'react-router-dom';
import {Phone,Mail,Link2,ArrowUpRight,Users,CheckCircle2,Circle,Plus,CalendarDays,Copy,Share2} from 'lucide-react';
import toast from 'react-hot-toast';
import {workspaceRequest,recordError} from '../operations/workspaceData';
import {WorkspaceError} from '../operations/WorkspaceUI';
import {OperationsModal} from '../operations/OperationsUI';
import {ContactSessions} from '../contacts/ContactRelatedTables';
import {useStudioPreferences} from '../common/StudioPreferences';
import {useStudioIdentity} from '../../../utils/studioIdentity';
import {formatWorkspaceDate,resolveWorkspaceTimezone} from '../../../utils/workspaceLocale';
import {studioDayKey} from '../../../utils/studioTime';
import {recordId,phoneHref,emailHref,directionsHref,deliveryHref} from '../../../utils/projectWorkspace';
import {projectChecklistSummary,projectNextStep,projectReadinessActions} from './projectReadiness';
import ProjectTeamChat from './ProjectTeamChat';
import './projectWorkspace.css';
import './projectOperations.css';
const stages=['Not started','In progress','Editing','In review','Awaiting your selection','Ready','Uploaded to Drive','Delivered'];
function ClientLink({quote}){
 const trigger = useRef(null);
 const [url,setURL]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const open=async()=>{if(busy)return;setBusy(true);setError('');try{const result=await workspaceRequest('get','/api/studio/quotations/'+quote._id+'/client-link'),u=new URL(result.url);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.search||u.hash||!/^\/quote\/(?:[a-f\d]{24}\.)?[a-f\d]{64}$/i.test(u.pathname))throw new Error('Invalid client link');setURL(u.href);}catch(e){setError(recordError(e));}finally{setBusy(false);}};
 return <><button ref={trigger} type="button" aria-haspopup="dialog" className="studio-button" onClick={open} disabled={busy}><Link2 size={15}/>{busy?'Opening…':'Client smart link'}</button><WorkspaceError error={error}/>{url&&<OperationsModal returnFocusRef={trigger} title="Share client smart link" onClose={()=>setURL('')} footer={<button type="button" className="studio-button" onClick={()=>setURL('')}>Done</button>}><p className="studio-muted">This link follows the saved client visibility settings.</p><input className="studio-input" aria-label="Client smart link" value={url} readOnly onFocus={e=>e.target.select()}/><div className="project-hub-actions"><button type="button" className="studio-button primary" onClick={async()=>{try{await navigator.clipboard.writeText(url);toast.success('Link copied');}catch{toast.error('Select and copy the link above.');}}}><Copy size={15}/>Copy link</button>{navigator.share&&<button type="button" className="studio-button" onClick={()=>navigator.share({title:'Your project',url}).catch(()=>{})}><Share2 size={15}/>Share</button>}<a className="studio-button" href={url} target="_blank" rel="noreferrer">Open link<ArrowUpRight size={15}/></a></div></OperationsModal>}</>;
}
export function ProjectOverview({detail,onTab,refreshing,loadError}){
 const {user}=useAuth();
 const {project,quotations=[],invoices=[],sessions=[],production={}}=detail,{preferences}=useStudioPreferences(),{identity}=useStudioIdentity(),timezone=resolveWorkspaceTimezone(preferences,identity?.timezone);
 const canViewContact = hasModuleAccess(user, 'contacts');
 const contact=project.contactId,phone=canViewContact && phoneHref(contact?.phone),email=canViewContact && emailHref(contact?.email),directions=directionsHref(project.location),quote=quotations.find(r=>r.status==='Accepted')||quotations.find(r=>r.status==='Sent'),tasks=production.tasks||[];
 const checklist=projectChecklistSummary(tasks);
 const canSchedule = canWriteWorkspaceModule(user, 'calendar');
 const shootDayAction = hasFeature(user?.workspace, 'shootDay')
  ? <Link className="studio-button" to={'/admin/shoot-day' + (project.startDate ? '?date=' + studioDayKey(project.startDate, timezone) : '')}>
      Open shoot day<ArrowUpRight size={15} aria-hidden="true"/>
    </Link>
  : <PlanLock feature="shootDay">Open shoot day</PlanLock>;
 const canPrepareLink = canWriteWorkspaceModule(user, 'quotations');
 const readiness = IS_COMMERCIAL_DEPLOYMENT ? [] : projectReadinessActions(detail,user).filter(step => {
  if (step.key === 'schedule') return canSchedule;
  if (step.key === 'crew') return project.status !== 'Archived' && canWriteWorkspaceModule(user,'projects');
  return canWriteWorkspaceModule(user,'production');
 });
 const next=IS_COMMERCIAL_DEPLOYMENT && !refreshing && !loadError ? projectNextStep(detail,user,{timezone}) : null;
 if(IS_COMMERCIAL_DEPLOYMENT) return <>
  <section className="studio-card project-hub-overview sx-project-overview">
   <div className="sx-project-next-step">
    <div className="project-hub-intro"><h2>Next step</h2><p className="sx-project-description">{next?.label || (refreshing ? 'Refreshing the project…' : 'Refresh this project to see its next step.')}</p></div>
    {next?.href && <Link className="studio-button primary" to={next.href}>{next.action}<ArrowUpRight size={16} aria-hidden="true"/></Link>}
    {next?.tab && <button type="button" className="studio-button primary" onClick={()=>onTab(next.tab)}>{next.action}<ArrowUpRight size={16} aria-hidden="true"/></button>}
   </div>
   <div className="project-hub-actions sx-project-contact-actions" role="group" aria-label="Client actions">
    {hasFullModuleAccess(user) && (quote || canPrepareLink) && (quote ? <ClientLink quote={quote}/> : <button type="button" className="studio-button" onClick={()=>onTab('documents')}><Link2 size={15} aria-hidden="true"/>Prepare client link</button>)}
    {phone && <a className="studio-button" href={phone}><Phone size={15} aria-hidden="true"/>Call client</a>}
    {email && <a className="studio-button" href={email}><Mail size={15} aria-hidden="true"/>Email client</a>}
    {directions && <a className="studio-button" href={directions} target="_blank" rel="noreferrer">Directions<ArrowUpRight size={15} aria-hidden="true"/></a>}
   </div>
   {!refreshing && !loadError && <ProjectTeamChat project={project} user={user} />}
  </section>
  {hasModuleAccess(user,'calendar') && <section className="studio-card project-hub-section sx-project-schedule"><header><CalendarDays size={18} aria-hidden="true"/><h2>Shoot schedule</h2></header>{sessions.length ? <ContactSessions sessions={sessions}/> : <p className="studio-muted">No sessions are scheduled for this project yet.</p>}<div className="project-hub-actions" role="group" aria-label="Schedule actions">{canSchedule && <Link className="studio-button" to={'/admin/calendar?'+new URLSearchParams({contact:recordId(contact),project:recordId(project)})}>Schedule a session<Plus size={15} aria-hidden="true"/></Link>}{shootDayAction}</div></section>}
  {hasModuleAccess(user,'production') && <section className="studio-card project-hub-section sx-project-work">
   <header><CheckCircle2 size={18} aria-hidden="true"/><h2>Delivery checklist</h2><button type="button" className="studio-button small" onClick={()=>onTab('delivery')}>View checklist<ArrowUpRight size={14} aria-hidden="true"/></button></header>
   {tasks.length ? <ul className="sx-project-work-list">{[...tasks].sort((a,b)=>Number(a.status==='completed')-Number(b.status==='completed')).slice(0,4).map(task=>{
    const completed = task.status === 'completed';
    const StateIcon = completed ? CheckCircle2 : Circle;
    return <li key={task._id}>
     <span className={'sx-project-work-state' + (completed ? ' is-complete' : '')} aria-hidden="true"><StateIcon size={18}/></span>
     <span><strong>{task.title}</strong><span className="sr-only">{completed ? 'Completed' : 'Pending'}</span><small>{task.deliveryType || 'Other'}{task.dueDate ? ' · Due '+formatWorkspaceDate(task.dueDate,preferences,identity?.timezone) : ''}</small></span>
     <span className="sx-project-work-stage">{task.productionStage || 'Not started'}</span>
    </li>;
   })}</ul> : <p className="studio-muted">No delivery tasks yet. Prepare your checklist in Delivery.</p>}
  </section>}
 </>;
 return <><section className="studio-card project-hub-overview"><div className="project-hub-intro"><span className="studio-eyebrow">PROJECT WORKSPACE</span><h2>Your next steps, connected.</h2><p>{project.startDate?formatWorkspaceDate(project.startDate,preferences,identity?.timezone):'Date to be confirmed'}{project.location?' · '+project.location:''}</p></div><div className="project-hub-actions">{hasFullModuleAccess(user) && (quote || canPrepareLink) && (quote?<ClientLink quote={quote}/>:<button type="button" className="studio-button" onClick={()=>onTab('documents')}><Link2 size={15}/>Prepare client link</button>)}{phone&&<a className="studio-button" href={phone}><Phone size={15}/>Call client</a>}{email&&<a className="studio-button" href={email}><Mail size={15}/>Email client</a>}{directions&&<a className="studio-button" href={directions} target="_blank" rel="noreferrer">Directions<ArrowUpRight size={15}/></a>}</div><div className="project-hub-shortcuts">{[['documents',(hasModuleAccess(user,'quotations')?quotations.length:0)+(hasModuleAccess(user,'invoices')?invoices.length:0),'Quotes & invoices'],['crew',(production.crew||[]).length,'Assigned crew'],['delivery',checklist.value,checklist.label]].filter(([tab])=>tab==='documents'?(hasModuleAccess(user,'quotations')||hasModuleAccess(user,'invoices')):hasModuleAccess(user,tab==='delivery'?'production':'crew')).map(([tab,value,label])=><button type="button" key={tab} onClick={()=>onTab(tab)}><strong className={typeof value==='string'&&value==='Not started'?'is-label':undefined}>{value}</strong><span>{label}</span><ArrowUpRight size={15}/></button>)}</div>{readiness.length>0&&<section className="project-hub-readiness" aria-label="Project readiness"><h3>Project readiness</h3><ul>{readiness.map(step=><li key={step.key}><span>{step.label}</span>{step.href?<Link className="studio-button small" to={step.href}>{step.action}<ArrowUpRight size={14}/></Link>:<button type="button" className="studio-button small" onClick={()=>onTab(step.tab)}>{step.action}<ArrowUpRight size={14}/></button>}</li>)}</ul></section>}</section>{hasModuleAccess(user,'calendar')&&<section className="studio-card project-hub-section"><header><CalendarDays size={18}/><h2>Shoot schedule</h2></header>{sessions.length?<ContactSessions sessions={sessions}/>:<p className="studio-muted">No sessions are scheduled for this project yet.</p>}<div className="project-hub-actions">{canSchedule && <Link className="studio-button" to={'/admin/calendar?'+new URLSearchParams({contact:recordId(contact),project:recordId(project)})}>Schedule a session<Plus size={15}/></Link>}{shootDayAction}</div></section>}</>;
}
export function ProjectOperations({production,mode,onSaved,projectId,projectStatus}){
 const {user} = useAuth();
 const editable = mode === 'crew'
  ? projectStatus !== 'Archived' && canWriteWorkspaceModule(user,'projects')
  : canWriteWorkspaceModule(user,'production');
 const [crewId,setCrewId]=useState(''),[title,setTitle]=useState(''),[due,setDue]=useState(''),[type,setType]=useState('Photos'),[busy,setBusy]=useState(''),[error,setError]=useState(''),lock=useRef(false),{preferences}=useStudioPreferences(),{identity}=useStudioIdentity();
 const creationKey=useRef(null);
 const mutate=async(method,path,payload,key)=>{if(!editable || lock.current)return false;lock.current=true;setBusy(key);setError('');try{await workspaceRequest(method,path,payload);await onSaved();return true;}catch(e){setError(recordError(e));return false;}finally{lock.current=false;setBusy('');}};
 if (mode === 'crew' && !hasFeature(user?.workspace, 'crew')) return (
  <section className="studio-card project-hub-section project-crew-panel">
   <header><Users size={18} aria-hidden="true"/><h2>Project crew</h2></header>
   <p className="studio-muted">Assign photographers and manage the team for this project on Plus or Pro.</p>
   <PlanLock feature="crew">Assign crew</PlanLock>
  </section>
 );
 if(!production?.lead)return <section className="studio-card project-hub-section"><h2>{mode==='crew'?'Crew':'Delivery'} connection needs review</h2><p className="studio-muted">{production?.warning||'Reload the project to retrieve its linked enquiry.'}</p>{hasModuleAccess(user,'enquiries') && <Link className="studio-button" to="/admin/crm">Review enquiries<ArrowUpRight size={15}/></Link>}</section>;
 const {lead,crew=[],roster=[],tasks=[]}=production,available=roster.filter(p=>p.status!=='Inactive'&&!(lead.people||[]).includes(p.name)&&roster.filter(o=>o.name===p.name).length===1);
 if (mode === 'crew') return (
  <section className="studio-card project-hub-section project-crew-panel">
   <header><Users size={18} aria-hidden="true"/><h2>Project crew</h2></header>
   <p className="studio-muted">Assignments use this project’s existing production workflow.</p>
   <WorkspaceError error={error}/>
   <div className="project-hub-crew">
    {crew.length ? crew.map(person => (
     <article key={person._id || person.name}>
      <div>
       <strong>{person.name}</strong>
       <small>{person.specialty || 'Assigned crew'}{person.unresolved && ' · Contact details need review'}</small>
       {person.unresolved && <Link to="/admin/crew">Review crew roster</Link>}
      </div>
      <div className="project-hub-crew-actions" role="group" aria-label={'Actions for ' + person.name}>
       {phoneHref(person.phone) && <a className="studio-icon-button" aria-label={'Call ' + person.name} href={phoneHref(person.phone)}><Phone size={16} aria-hidden="true"/></a>}
       {emailHref(person.email) && <a className="studio-icon-button" aria-label={'Email ' + person.name} href={emailHref(person.email)}><Mail size={16} aria-hidden="true"/></a>}
       {editable && <button type="button" className="studio-button small project-hub-crew-remove" aria-label={'Remove ' + person.name + ' from project'} disabled={!person._id || Boolean(busy)} onClick={() => {
        if (person._id && window.confirm('Remove ' + person.name + ' from this project?')) {
         mutate('patch', '/api/studio-projects/' + projectId + '/crew', {action: 'remove', photographerId: person._id}, person.name);
        }
       }}>Remove</button>}
      </div>
     </article>
    )) : <p className="studio-muted">No crew members assigned yet.</p>}
   </div>
   {editable && <form className="project-hub-add" onSubmit={async e => {
    e.preventDefault();
    if (available.some(p => recordId(p) === crewId) && await mutate('patch', '/api/studio-projects/' + projectId + '/crew', {action: 'assign', photographerId: crewId}, 'crew')) setCrewId('');
   }}>
    <label className="studio-field">Assign crew
     <StudioSelect title="Assign crew" className="studio-input" value={crewId} onChange={e => setCrewId(e.target.value)} required disabled={Boolean(busy)}>
      <option value="">Choose a crew member</option>
      {available.map(p => <option key={p._id} value={p._id}>{p.name} · {p.specialty}</option>)}
     </StudioSelect>
    </label>
    <StudioButton type="submit" variant="primary" icon={Plus} disabled={!crewId || Boolean(busy)}>Assign</StudioButton>
   </form>}
  </section>
 );
 const addTask=async event=>{
  event.preventDefault();
  if(lock.current||!title.trim())return;
  creationKey.current ||= newRecordCreationKey();
  const payload={title:title.trim(),lead:lead._id,dueDate:due||null,deliveryType:type,productionStage:'Not started',clientVisible:false,creationKey:creationKey.current};
  if(await mutate('post','/api/tasks',payload,'new')){
   creationKey.current=null;setTitle('');setDue('');
  }
 };
 return (
  <section className="studio-card project-hub-section project-delivery-panel">
   <header><CheckCircle2 size={18} aria-hidden="true"/><h2>Delivery &amp; checklist</h2></header>
   <WorkspaceError error={error}/>
   <div className="project-hub-task-list">
    {tasks.length ? tasks.map(task => {
     const completed = task.status === 'completed';
     const TaskState = completed ? CheckCircle2 : Circle;
     const link = deliveryHref(task.deliveryUrl);
     return (
      <article className="project-hub-task" key={task._id}>
       <button type="button" className="studio-icon-button project-task-toggle" aria-pressed={completed} aria-label={(completed ? 'Reopen ' : 'Complete ') + task.title} disabled={!editable || Boolean(busy)} onClick={() => mutate('patch', '/api/tasks/' + task._id, {status: completed ? 'pending' : 'completed'}, task._id)}>
        <TaskState size={20} aria-hidden="true"/>
       </button>
       <div className="project-task-copy">
        <strong>{task.title}</strong>
        <div className="project-task-meta">
         <small>{task.deliveryType || 'Other'} · {task.assignee?.name || 'Unassigned'}</small>
         {task.dueDate && <small>Due {formatWorkspaceDate(task.dueDate, preferences, identity?.timezone)}</small>}
         <small>{task.clientVisible ? 'Client-visible task' : 'Studio only'}</small>
        </div>
        {task.clientUpdate && <p>{task.clientUpdate}</p>}
        {link && <a href={link} target="_blank" rel="noreferrer">Open deliverable<ArrowUpRight size={13} aria-hidden="true"/></a>}
       </div>
       {editable ? <StudioSelect className="studio-input" aria-label={'Stage for ' + task.title} value={task.productionStage || 'Not started'} disabled={Boolean(busy)} onChange={e => mutate('patch', '/api/tasks/' + task._id, {productionStage: e.target.value}, task._id)}>
        {stages.map(stage => <option key={stage}>{stage}</option>)}
       </StudioSelect> : <small className="project-task-stage">{task.productionStage || 'Not started'}</small>}
      </article>
     );
    }) : <p className="studio-muted">No delivery tasks yet.{editable && ' Add the next step or apply a production template.'}</p>}
   </div>
   {editable && <form className="project-hub-task-add" onSubmit={addTask}>
    <label className="studio-field">New task<input className="studio-input" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} required disabled={Boolean(busy)}/></label>
    <label className="studio-field">Deliverable
     <StudioSelect title="Deliverable" className="studio-input" value={type} onChange={e => setType(e.target.value)} disabled={Boolean(busy)}>
      {['Photos','Album','Traditional video','Cinematic video','Other'].map(v => <option key={v}>{v}</option>)}
     </StudioSelect>
    </label>
    <label className="studio-field">Due date<input className="studio-input" type="date" value={due} onChange={e => setDue(e.target.value)} disabled={Boolean(busy)}/></label>
    <button className="studio-button primary" disabled={!title.trim() || Boolean(busy)}><Plus size={15} aria-hidden="true"/>Add task</button>
   </form>}
   <Link className="studio-button project-task-advanced" to={'/admin/post-production?project=' + lead._id}>{editable ? 'Advanced task options & templates' : 'View tasks'}<ArrowUpRight size={15} aria-hidden="true"/></Link>
  </section>
 );
}
