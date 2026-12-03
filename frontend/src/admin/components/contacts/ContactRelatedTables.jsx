import { useAuth } from '../../../context/AuthContext';
import { hasModuleAccess } from '../../../utils/moduleAccess';
import { useStudioPreferences } from '../common/StudioPreferences';
import { useStudioIdentity } from '../../../utils/studioIdentity';
import { formatWorkspaceDate, formatWorkspaceTime, resolveWorkspaceTimezone } from '../../../utils/workspaceLocale';
import { eventScheduleRange } from '../../../utils/eventSchedule';
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { rupees } from "../operations/workspaceData";
import { contactPaymentTotals } from "./contactPaymentTotals";
import { quotationStatus } from "../../../utils/quotationStatus";

const phoneTableClasses = " studio-phone-record-table studio-phone-detail-table";

function useContactLocale() {
  const { preferences } = useStudioPreferences();
  const { identity } = useStudioIdentity();
  return { preferences, timezone: resolveWorkspaceTimezone(preferences, identity?.timezone) };
}

export function ContactDocuments({
  quotations = [],
  invoices = [],
  documents = [],
  onDraft,
  fitContactPanel = false,
}) {
  const { user } = useAuth();
  const { preferences, timezone } = useContactLocale();
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => setClock(Date.now()), 60000);
    return () => clearInterval(interval);
  }, []);
  const rows = [
    ...quotations.filter(() => hasModuleAccess(user, 'quotations')).map((item) => ({
      ...item,
      label: item.title || (item.documentNumber ? `Quote #${item.documentNumber}` : "Quote"),
      reference: item.title && item.documentNumber ? `Quote #${item.documentNumber}` : "",
      kind: "Quote",
      status: quotationStatus(item, clock),
      amount: item.totalPaise == null ? "—" : rupees(item.totalPaise / 100),
      url: "/admin/quotations?quote=" + item._id,
    })),
    ...invoices.filter(() => hasModuleAccess(user, 'invoices')).map((item) => ({
      ...item,
      label:
        "Invoice" +
        (item.invoiceNumber || item.documentNumber
          ? ` #${item.invoiceNumber || item.documentNumber}`
          : item.clientName ? " · " + item.clientName : ""),
      status: item.documentStatus === 'Sent' ? 'Issued' : item.documentStatus || item.status,
      kind: "Invoice",
      amount: item.total == null ? "—" : rupees(item.total),
      url: "/admin/invoices/" + item._id,
    })),
    ...documents
      .filter((item) => item.type !== 'Message' && hasModuleAccess(user, 'contacts'))
      .map((item) => ({
        ...item,
        label: item.title || item.type || "Document",
        kind: item.type || "Document",
        amount: "—",
      })),
  ];
  return rows.length ? (
    <div className="reference-table-scroll contact-related-records">
      <table role="table" aria-label="Client documents" className={"reference-table contact-document-table" + (fitContactPanel ? "" : phoneTableClasses)}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Document</th>
            <th role="columnheader" scope="col">Type</th>
            <th role="columnheader" scope="col">Status</th>
            <th role="columnheader" scope="col" className="contact-amount-cell">Amount</th>
            <th role="columnheader" scope="col">Created</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map((item) => (
            <tr role="row" key={`${item.kind}-${item._id}`}>
              <td role="cell" data-label="Document">
                {item.url ? (
                  <Link className="reference-green-link" to={item.url}>
                    <span>
                      <strong>{item.label}</strong>
                      {item.reference && <><br />{item.reference}</>}
                    </span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="reference-text-button"
                    aria-haspopup="dialog"
                    onClick={() => onDraft(item)}
                  >
                    {item.label}
                  </button>
                )}
              </td>
              <td role="cell" data-label="Type">{item.kind}</td>
              <td role="cell" data-label="Status">
                {item.status ? <span className="reference-status neutral">{item.status}</span> : "—"}
              </td>
              <td role="cell" data-label="Amount" className="contact-amount-cell">{item.amount}</td>
              <td role="cell" data-label="Created">{formatWorkspaceDate(item.createdAt, preferences, timezone)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p className="reference-empty">
      No documents to show.
    </p>
  );
}
export function ContactPayments({ invoices = [], fitContactPanel = false }) {
  const { user } = useAuth();
  if (!hasModuleAccess(user, 'finance') || !hasModuleAccess(user, 'invoices')) return null;
  const issued = invoices.filter(
    (item) =>
      !["Draft", "Cancelled", "Archived"].includes(item.documentStatus) &&
      item.status !== "Cancelled",
  );
  return issued.length ? (
    <div className="reference-table-scroll contact-related-records">
      <table role="table" aria-label="Client payments" className={"reference-table contact-payment-table" + (fitContactPanel ? "" : phoneTableClasses)}>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">Invoice</th>
            <th role="columnheader" scope="col" className="contact-amount-cell">Total</th>
            <th role="columnheader" scope="col" className="contact-amount-cell">Advance recorded</th>
            <th role="columnheader" scope="col" className="contact-amount-cell">Balance</th>
            <th role="columnheader" scope="col">Status</th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          {issued.map((item) => (
            <tr role="row" key={item._id}>
              <td role="cell" data-label="Invoice">
                <Link
                  className="reference-green-link"
                  to={`/admin/invoices/${item._id}`}
                >
                  {item.invoiceNumber || item.documentNumber || item.clientName || "Invoice"}
                </Link>
              </td>
              <td role="cell" data-label="Total" className="contact-amount-cell">{rupees(item.total)}</td>
              <td role="cell" data-label="Advance recorded" className="contact-amount-cell">{rupees(item.advancePaid)}</td>
              <td role="cell" data-label="Balance" className="contact-amount-cell">
                {rupees(
                  item.status === "Paid"
                    ? 0
                    : Math.max(0, (item.total || 0) - (item.advancePaid || 0)),
                )}
              </td>
              <td role="cell" data-label="Status">{item.status || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p className="reference-empty">
      No issued invoices or payment records for this contact yet.
    </p>
  );
}
export function ContactPaymentSummary({ invoices = [] }) {
  const { user } = useAuth();
  if (!hasModuleAccess(user, 'finance') || !hasModuleAccess(user, 'invoices')) return null;
  const totals = contactPaymentTotals(invoices);
  return (
    <div className="reference-payment-summary">
      {[
        ["Paid", totals.paid],
        ["Upcoming", totals.upcoming],
        ["Past due", totals.pastDue],
      ].map(([label, value]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{rupees(value)}</strong>
        </div>
      ))}
    </div>
  );
}
export function ContactSessions({ sessions = [] }) {
  const { preferences, timezone } = useContactLocale();
  return sessions.length ? (
    <div className="reference-list">
      {sessions.map((item) => {
        const { startDay, endDay, multiDay } = eventScheduleRange(item, timezone);
        const date = day => formatWorkspaceDate(day, preferences, timezone);
        const dateLabel = item.allDay && multiDay ? `${date(startDay)} – ${date(endDay)}` : date(startDay);
        const timeLabel = item.allDay ? "All day" : `${formatWorkspaceTime(item.start, preferences, timezone)} · ${timezone}`;
        const schedule = startDay ? `${dateLabel} · ${timeLabel}` : "Date not set";
        return (
          <Link to={'/admin/calendar?event=' + item._id} className="reference-list-row" key={item._id}>
            <span>
              <strong>{item.title || "Untitled session"}</strong>
              <small>{schedule}{item.location && ` · ${item.location}`}</small>
            </span>
            {item.type && <span className="reference-status neutral">{item.type}</span>}
          </Link>
        );
      })}
    </div>
  ) : (
    <p className="reference-empty">No sessions scheduled yet.</p>
  );
}
export function ContactConversations({ documents = [], onDraft }) {
  const messages = documents.filter((item) => item.type === "Message");
  return messages.length ? (
    <div className="reference-list">
      {messages.map((item) => (
        <button
          type="button"
          aria-haspopup="dialog"
          className="reference-list-row"
          key={item._id}
          onClick={() => onDraft(item)}
        >
          <span>
            <strong>{item.title || "Untitled message"}</strong>
            <small>{item.content?.trim().slice(0, 110) || "No message text yet"}</small>
          </span>
          <span className="reference-status neutral">{item.status || "Draft"}</span>
        </button>
      ))}
    </div>
  ) : (
    <p className="reference-empty">No message drafts yet.</p>
  );
}
