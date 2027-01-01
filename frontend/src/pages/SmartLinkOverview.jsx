import {
  ArrowRight, CalendarDays, Check, CircleCheck, FileText, Film, FolderOpen,
  LockKeyhole, Receipt, Wallet,
} from 'lucide-react';
import { VisionAppearance } from '../saas/VisionAppearance';
import { clientDate as date } from '../utils/clientProjectData';
import SmartLinkMotion from './SmartLinkMotion';
import { resolveStudioImage } from '../utils/settingsDefaults';
import { API_BASE_URL } from '../utils/apiConfig';

const mark = '/assets/studio-x-os/mark-20261104.webp';

export function SmartLinkHeader({ studio, appearance, onChange }) {
  return (
    <header className="sl-header">
      <div className="sl-brand">
        <img src={resolveStudioImage(studio?.logoUrl || mark, API_BASE_URL)} alt=""
          onError={event => { if (event.currentTarget.getAttribute('src') !== mark) event.currentTarget.src = mark; }} />
        <div><strong>{studio?.name || 'Studio X OS'}</strong><span>Client Smart Link</span></div>
      </div>
      <span className="sl-private"><LockKeyhole size={14} aria-hidden="true" /> Private project</span>
      <VisionAppearance value={appearance} onChange={onChange} />
    </header>
  );
}

function PaymentProgress({ invoice }) {
  if (!(invoice.total > 0) || invoice.paid === null) return null;
  const percent = invoice.balance === 0 ? 100 : Math.min(99, Math.round(invoice.paid / invoice.total * 100));
  return (
    <div className="sl-ring">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="45" />
        <circle cx="50" cy="50" r="45" pathLength="100" strokeDasharray={percent + ' 100'} />
      </svg>
      <strong>{percent}%</strong><span>Paid</span>
    </div>
  );
}

function NextAction({ agreement, quote, summary, openSection, money, paymentAction, onPay, error }) {
  const { quotation, payments, invoice, production } = summary;
  const expired = quotation.status === 'Expired';
  const accepted = quotation.status === 'Accepted';
  const signing = agreement?.status === 'Pending';
  const payable = !signing && payments.available && payments.balance > 0;
  const next = payments.next;
  const showDelivery = production.published > 0;
  const underway = production.progressVisible && production.state === 'in_progress';
  const deadline = quote.validUntil || quote.expiresAt;
  const validity = quote.expiryEnabled !== false && Number.isFinite(Date.parse(deadline)) && deadline;
  const hasTotal = quotation.total !== null;
  let action;
  if (!accepted) {
    action = {
      Icon: FileText, label: expired ? 'Quotation expired' : 'Your quotation',
      title: hasTotal ? money(quotation.total, quotation.currency) : 'Your proposal',
      detail: expired ? 'Ask your studio for a new quotation.' : validity ? 'Valid until ' + date(validity) : 'Review the services and pricing from your studio.',
      button: expired ? 'View quotation' : 'Review quotation', section: 'quotation',
    };
  } else if (signing) {
    action = {
      Icon: FileText, label: 'Your contract', title: 'Ready to sign',
      detail: agreement.whatsappVerification ? 'Review the terms and confirm with a WhatsApp code.' :
        'Review the terms and confirm with a code sent to your email.',
      button: 'Review contract', section: 'contract',
    };
  } else if (payable) {
    action = {
      Icon: Wallet, label: next ? 'Next payment' : 'Remaining balance',
      title: money(next?.amount ?? payments.balance),
      detail: next?.dueDate ? (next.state === 'Overdue' ? 'Overdue since ' : 'Due ') + date(next.dueDate)
        : payments.scheduleKnown ? 'Date to be confirmed' : 'Your studio will confirm the payment schedule.',
      button: paymentAction, section: 'payments',
    };
  } else if (showDelivery || underway) {
    action = showDelivery
      ? { Icon: FolderOpen, label: 'Your collection', title: 'Files available', detail: 'Open the files shared by your studio.', button: 'View delivery', section: 'delivery' }
      : { Icon: Film, label: 'Post-production', title: 'Editing in progress', detail: 'Follow the latest updates from your studio.', button: 'View progress', section: 'delivery' };
  } else if (invoice.available) {
    action = {
      Icon: Receipt, label: 'Your invoice', title: payments.balance === 0 ? 'Paid in full' : 'Invoice issued',
      detail: invoice.total === null ? invoice.number : 'Invoice total ' + money(invoice.total),
      button: 'View invoice', section: 'invoice',
    };
  } else {
    action = {
      Icon: CircleCheck, label: 'Booking details', title: 'Quote accepted',
      detail: quotation.acceptedAt ? 'Confirmed on ' + date(quotation.acceptedAt) : 'Your studio has your confirmation.',
      button: 'View quotation', section: 'quotation',
    };
  }
  const { Icon } = action;
  return (
    <section className="sl-action-panel" aria-labelledby="sl-action-title">
      <div className="sl-action-heading">
        <span><Icon size={18} aria-hidden="true" />{action.label}</span>
        {payable && <button type="button" onClick={() => openSection('payments')}>Schedule<ArrowRight size={15} aria-hidden="true" /></button>}
      </div>
      <div className="sl-amount">
        <div>
          <h2 id="sl-action-title">{action.title}</h2>
          <p className={payable && next?.state === 'Overdue' ? 'sl-overdue' : undefined}>
            {((payable && next?.dueDate) || (!accepted && validity && !expired)) && <CalendarDays size={15} aria-hidden="true" />}
            {action.detail}
          </p>
        </div>
        {payable && <PaymentProgress invoice={invoice} />}
      </div>
      <button type="button" className="sl-primary" disabled={payable && !!error}
        onClick={payable ? onPay : () => openSection(action.section)}>
        {action.button}<ArrowRight size={17} aria-hidden="true" />
      </button>
    </section>
  );
}

function ProjectProgress({ summary, openSection }) {
  const { payments, production, invoice } = summary;
  const delivered = production.state === 'delivered';
  const started = production.state === 'in_progress';
  const steps = [
    { title: 'Quotation', detail: 'Accepted', section: 'quotation', done: true, icon: <FileText aria-hidden="true" /> },
    ...(payments.visible ? [{
      title: 'Invoice', section: 'invoice', icon: <Receipt aria-hidden="true" />, done: invoice.available,
      detail: invoice.available ? 'Issued' : invoice.state === 'cancelled' ? 'Cancelled' : 'In preparation',
    }] : []),
    ...(production.visible && production.progressVisible ? [{
      title: 'Production', section: 'delivery', icon: <Film aria-hidden="true" />, done: delivered,
      detail: delivered ? 'Complete' : started ? 'In progress' : 'Upcoming',
      percent: production.completionPercent,
    }] : []),
    ...(production.visible && production.deliverablesVisible ? [{
      title: 'Delivery', section: 'delivery', icon: <FolderOpen aria-hidden="true" />, done: delivered,
      detail: delivered ? 'Delivered' : production.published > 0 ? 'Files available'
        : production.completed > 0 ? production.completed + ' of ' + production.total + ' complete' : 'Upcoming',
    }] : []),
  ];
  if (steps.length < 2) return null;
  return (
    <section className="sl-progress" aria-label="Project timeline">
      <ol>
        {steps.map(({ title, section, detail, done, percent, icon }) => (
          <li key={title} data-done={done || undefined}>
            <button type="button" onClick={() => openSection(section)}>
              <span className="sl-step-icon">{done ? <Check aria-hidden="true" /> : icon}</span>
              <span>{title}<small>{detail}{percent != null && !done && ' · ' + percent + '%'}</small></span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function SmartLinkOverview(props) {
  const { quote, summary, openSection, error, loading } = props;
  const { quotation, production } = summary;
  const accepted = quotation.status === 'Accepted';
  const stage = !accepted ? quotation.status === 'Expired' ? 'Expired' : 'For review'
    : production.progressVisible && production.state === 'delivered' ? 'Delivered'
    : production.progressVisible && production.state === 'in_progress' ? 'In production'
    : 'Quote accepted';
  return (
    <div className="sl-overview">
      <div className="sl-highlights">
        <section className="sl-hero" aria-labelledby="client-project-title">
          <SmartLinkMotion mode={props.appearance} />
          <div className="sl-hero-meta">
            <span><i aria-hidden="true" data-expired={quotation.status === 'Expired' || undefined} />{stage}</span>
            {quotation.number && <span>{quotation.number}</span>}
          </div>
          <div>
            <h1 id="client-project-title" tabIndex={-1}>{quote.clientName || 'Your project'}</h1>
            {quote.title && <p>{quote.title}</p>}
          </div>
        </section>
        {loading ? <div className="sl-action-panel sl-pending" role="status">Loading your project…</div> : <NextAction {...props} />}
      </div>
      {accepted && !loading && !error && <ProjectProgress summary={summary} openSection={openSection} />}
      <h2 className="sl-details-title">Project details</h2>
    </div>
  );
}
