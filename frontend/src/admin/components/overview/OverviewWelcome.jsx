import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Camera, RefreshCw } from 'lucide-react';
import { nextOverviewIdea } from '../../../utils/overviewInspiration';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import OverviewFluidBackdrop from './OverviewFluidBackdrop';
import './overviewInspiration.css';
import './overviewFluidBackdrop.css';

const inspirationKey = 'studio-overview-last-idea';
const initialIdea = () => {
  try { return nextOverviewIdea(sessionStorage.getItem(inspirationKey)); }
  catch { return nextOverviewIdea(); }
};

export default function OverviewWelcome({ name, greeting, date, todayCount, pending }) {
  const [idea, setIdea] = useState(initialIdea);
  useEffect(() => {
    try { sessionStorage.setItem(inspirationKey, idea.id); } catch { /* Reading ideas also works without storage. */ }
  }, [idea.id]);
  return <section className="ov-welcome" aria-labelledby="ov-welcome-title">
    {IS_COMMERCIAL_DEPLOYMENT ? <OverviewFluidBackdrop /> : <>
      <img className="ov-welcome-photo" src="/assets/banner/dsc05646-1280.webp" alt="" />
      <div className="ov-welcome-light" aria-hidden="true" />
    </>}
    <div className="ov-welcome-copy"><span>{greeting}, {name}</span>
      <div className="ov-inspiration-content" aria-live="polite" aria-atomic="true"><div className="ov-inspiration-story" key={idea.id}><span className="ov-inspiration-category">{idea.category}</span><h2 id="ov-welcome-title">{idea.title}</h2><p>{idea.detail}</p></div></div>
      <div className="ov-inspiration-actions"><Link to={idea.to}>{idea.action}<ArrowUpRight size={15} /></Link><button type="button" aria-label="Show another studio idea" onClick={() => setIdea(current => nextOverviewIdea(current.id))}><RefreshCw size={14} /><span>Another idea</span></button></div>
    </div>
    <div className="ov-welcome-glass" aria-hidden="true"><Camera size={30} strokeWidth={1.4} /></div>
    <div className="ov-welcome-note"><small>{date}</small><strong>More creating.<br />Less chasing.</strong><span>{todayCount ?? '—'} {todayCount === 1 ? 'event' : 'events'} remaining today · {pending ?? '—'} {pending === 1 ? 'task' : 'tasks'} to do</span></div>
  </section>;
}
