import { motion as Motion } from 'framer-motion';
import { BookingInsight, RhythmInsight, ActivityInsight, PipelineRings, WeekStrip } from './OverviewInsights';
import useReducedStudioMotion from '../operations/useReducedStudioMotion';

export default function OverviewCardGrid({ items, todayMode, reduceMotion, cardContent, welcome, overview, error, remove }) {
  const systemReduced = useReducedStudioMotion();
  const reduced = reduceMotion || systemReduced;
  const revision = (todayMode ? 'today:' : 'insights:') + items.map(item => item.id).join(',');
  // Keep the charts and their calculations in this lazy grid. Commercial
  // Today uses the workdesk directly and never renders these cards.
  const pipeline = overview?.pipeline || [];
  const total = pipeline.reduce((sum, item) => sum + Math.max(0, Number(item.count) || 0), 0);
  const bookedEnquiries = Math.max(0, Number(pipeline.find(item => item.status === 'Converted')?.count) || 0);
  const conversion = total > 0 ? Math.round(bookedEnquiries / total * 100) : null;
  const cards = {
    ...cardContent,
    inspiration: welcome,
    activityStreak: <WeekStrip insights={overview?.insights} />,
    bookingMomentum: <BookingInsight insights={overview?.insights} loading={!overview && !error} conversion={conversion} total={total} booked={bookedEnquiries} remove={remove('bookingMomentum', 'Booking momentum')} />,
    productionPulse: <RhythmInsight insights={overview?.insights} loading={!overview && !error} remove={remove('productionPulse', 'Studio rhythm')} />,
    activityMap: <ActivityInsight insights={overview?.insights} loading={!overview && !error} remove={remove('activityMap', 'Activity map')} />,
    enquiryPipeline: <PipelineRings pipeline={pipeline} loading={!overview && !error} unavailable={!overview && Boolean(error)} remove={remove('enquiryPipeline', 'Pipeline performance')} />,
  };
  return <div className={'ov-reference-grid' + (todayMode ? ' is-today' : '')}>
    {items.map(({ id, spans }) => <Motion.div
      key={id}
      className={'ov-layout-slot ' + (id === 'inspiration' ? 'ov-welcome-slot' : id === 'activityStreak' ? 'ov-week-slot' : 'ov-reference-slot ov-slot-' + id)}
      data-overview-slot={id}
      style={{ '--ov-span-desktop': spans.desktop, '--ov-span-tablet': spans.tablet, '--ov-span-phone': spans.phone }}
      layout={reduced ? false : 'position'}
      layoutDependency={revision}
      initial={false}
      transition={{ layout: { duration: reduced ? 0 : 0.28, ease: [0.16, 1, 0.3, 1] } }}
    >{cards[id]}</Motion.div>)}
  </div>;
}
