import { Link } from 'react-router-dom';
import { ArrowUpRight, CalendarClock } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import { WorkspaceEmpty } from '../operations/WorkspaceUI';
import { rupees } from '../operations/workspaceData';
import { calendarDateLabel } from '../calendar/calendarData';
import './financeDue.css';

const invoiceReference = invoice => invoice.documentNumber || invoice.invoiceNumber || invoice.reference || '';
const countLabel = count => count + (count === 1 ? ' invoice' : ' invoices');
const overdueLabel = days => days ? days + (days === 1 ? ' day overdue' : ' days overdue') : 'Due today';

export default function DuePayments({ rows, query = '', timezone, invoiceLinkState, onClearSearch }) {
  const search = query.trim().toLowerCase();
  const visible = search ? rows.filter(({ invoice, installments }) =>
    [invoice.clientName, invoiceReference(invoice), ...installments.map(item => item.label)]
      .join(' ').toLowerCase().includes(search)
  ) : rows;
  const totalPaise = visible.reduce((sum, row) => sum + Math.round(row.amountDue * 100), 0);

  return <section className="finance-due-queue" aria-labelledby="finance-due-heading">
    <header className="finance-due-heading">
      <div>
        <h2 id="finance-due-heading">Due now</h2>
        <p>Unpaid amounts due today or earlier.</p>
      </div>
      {visible.length > 0 && <div className="finance-due-total" role="status">
        <strong>{rupees(totalPaise / 100)}</strong>
        <span>{search ? visible.length + ' of ' + countLabel(rows.length) : 'Across ' + countLabel(rows.length)}</span>
      </div>}
    </header>
    {!visible.length ? (
      <WorkspaceEmpty
        title={search ? 'No matching due payments' : 'No invoice payments due now'}
        description={search ? 'Try another client, invoice number or payment label.' : 'Issued invoices with unpaid amounts due today or earlier appear here.'}>
        {search && onClearSearch && <StudioButton type="button" onClick={onClearSearch}>Clear search</StudioButton>}
      </WorkspaceEmpty>
    ) : <>
      <div className="finance-due-records">
        <table className="finance-due-table" aria-label="Invoices due now" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Client / invoice</th>
              <th scope="col" role="columnheader">Due date</th>
              <th scope="col" role="columnheader">Amount due now</th>
              <th scope="col" role="columnheader"><span className="sr-only">Invoice</span></th>
            </tr>
          </thead>
          <tbody role="rowgroup">{visible.map(({ invoice, dueDate, daysOverdue, amountDue, outstanding, installments }) => {
            const client = invoice.clientName || 'Client';
            const reference = invoiceReference(invoice);
            const timing = overdueLabel(daysOverdue);
            return <tr key={invoice._id} role="row">
              <td className="finance-due-client" role="cell">
                <strong>{client}</strong>
                {reference && <small>{reference}</small>}
              </td>
              <td className="finance-due-deadline" role="cell">
                <time className="finance-due-date" dateTime={dueDate}>
                  <CalendarClock size={15} aria-hidden="true" />{calendarDateLabel(dueDate, {}, timezone)}
                </time>
                <small>
                  <span className={'finance-due-timing ' + (daysOverdue ? 'is-overdue' : 'is-today')}>{timing}</span>
                  {installments.length > 1 && <span> · {installments.length} installments</span>}
                </small>
              </td>
              <td className="finance-due-amount" role="cell">
                <span className="finance-due-mobile-label" aria-hidden="true">Due now</span>
                <strong><bdi>{rupees(amountDue)}</bdi></strong>
                {outstanding !== amountDue && <small><bdi>{rupees(outstanding)}</bdi> total balance</small>}
              </td>
              <td className="finance-due-action" role="cell">
                <Link className="studio-button finance-open-invoice" to={'/admin/invoices/' + encodeURIComponent(invoice._id)}
                  state={invoiceLinkState} aria-label={'Open invoice ' + (reference ? reference + ' ' : '') + 'for ' + client}>
                  Open <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <footer>Dates in {timezone}. Only issued INR invoices with unpaid amounts due now are shown.</footer>
    </>}
  </section>;
}
