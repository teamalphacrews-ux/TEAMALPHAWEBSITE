import { useCallback, useEffect, useState } from "react";
import { TEAM_ALPHA_LOGO } from "../utils/branding";
import { DEFAULT_QUOTE_WALLPAPER } from "../utils/quoteWallpapers";
import { useParams } from "react-router-dom";
import axios from "axios";
import { Printer, Download } from "lucide-react";
import ClientPaymentDialog from "./ClientPaymentDialog";
import useClientPayment from "./useClientPayment";
import { paymentOptions } from "../utils/clientPayment";
import { API_BASE_URL } from "../utils/apiConfig";
import { resolveStudioImage } from '../utils/settingsDefaults';
import { documentAccentInk } from "../utils/documentAccent";
import "../admin/pages/invoiceWorkspace.css";
import "./studioClientGlass.css";
import "./clientDocumentLayout.css";
import "./clientPhoneDocuments.css";
import "./publicInvoiceDocument.css";
import usePhoneDocumentTheme from "./usePhoneDocumentTheme";
import { IS_COMMERCIAL_DEPLOYMENT } from "../saas/release";
const money = (value) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(
    Number(value || 0),
  );
import {
  invoiceDate as date,
  invoiceRows as rows,
  downloadInvoice,
} from "../utils/invoiceDocument";

export function InvoiceDocument({ invoice, preview = false, paymentEndpoint, onPaymentVerified, onMakePayment, paymentLabel }) {
  const DocumentBody = onMakePayment || preview ? "section" : "main";
  const payment = useClientPayment(invoice, paymentEndpoint, onPaymentVerified, preview);
  const actionLabel = preview ? "Payment instructions" : payment.review ? "Check payment status" : paymentLabel || (
    paymentOptions(invoice, { allowCheckout: Boolean(paymentEndpoint) && typeof onPaymentVerified === "function" }).available
      ? "Make payment" : "Payment details"
  );
  const [pdfError, setPdfError] = useState("");
  const i = invoice,
    items = rows(i),
    paid = i.status === "Paid" ? Number(i.total) : Number(i.advancePaid || 0),
    outstanding = Math.max(0, i.total - paid);
  const schedule =
    (i.paymentScheduleEnabled
      ? (i.paymentSchedule || []).filter(p => p && typeof p === "object").slice().sort((a, b) => String(a.dueDate || "").localeCompare(String(b.dueDate || "")))
      : [{ amountPaise: Math.round(i.total * 100), dueDate: i.dueDate }]) || [];
  const payments = schedule.map((p, index) => {
    const credit = Math.max(
      0,
      Math.round(paid * 100) -
        schedule
          .slice(0, index)
          .reduce((sum, previous) => sum + previous.amountPaise, 0),
    );
    return { ...p, remaining: Math.max(0, p.amountPaise - credit) };
  });
  const next = payments.find((p) => p.remaining > 0);
  const cancelled = i.status === "Cancelled" || i.documentStatus === "Cancelled";
  const nextDate = date(next?.dueDate || i.dueDate);
  const studioName = i.studio?.name || "Team Alpha";
  const logo = resolveStudioImage(i.studio?.logoUrl || TEAM_ALPHA_LOGO, API_BASE_URL);
  const documentNumber = i.documentNumber || "INV-" + String(i._id || "").slice(-8).toUpperCase();
  const status = cancelled ? "Cancelled" : i.status === "Paid" ? "Paid" : i.documentStatus === "Sent" ? "Issued" : i.documentStatus || "Draft";
  const design = i.design || {};
  const accent = /^#[a-f\d]{6}$/i.test(design.accentColor || "")
    ? design.accentColor
    : "#1f2927";
  const safeCover =
    /^\/assets\/[\w./-]+$/.test(design.coverUrl || "") ||
    /^https:\/\//.test(design.coverUrl || "")
      ? design.coverUrl
      : DEFAULT_QUOTE_WALLPAPER;
  return (
    <div
      className={`invoice-public invoice-review font-${design.fontFamily || "modern"}${IS_COMMERCIAL_DEPLOYMENT ? " studio-client-glass" : ""}`}
      style={{
        "--invoice-accent": accent,
        "--invoice-accent-ink": documentAccentInk(accent),
        "--invoice-cover": `url(${JSON.stringify(safeCover)})`,
      }}
    >
      <meta name="robots" content="noindex,nofollow" />
      <meta name="referrer" content="no-referrer" />
      {preview && !IS_COMMERCIAL_DEPLOYMENT && (
        <div className="invoice-preview-strip">
          Previewing invoice as studio owner.
        </div>
      )}
      <header className="invoice-client-hero">
        <div className="invoice-hero-brand">
          {design.showLogo !== false && <img src={logo} alt="" />}
          <strong>{studioName}</strong>
        </div>
        <div className="invoice-hero-entry">
          <h1>{i.clientName?.trim() ? "Hi " + i.clientName.trim().split(/\s+/)[0] + "," : "Your invoice"}</h1>
          <p>{cancelled ? "This invoice has been cancelled." : outstanding > 0
            ? "Your next payment of " + money((next?.remaining || outstanding * 100) / 100) + (nextDate === "—" ? " is outstanding." : " is due on " + nextDate + ".")
            : "Thank you. Your invoice is paid."}</p>
        </div>
      </header>
      <DocumentBody className="invoice-client-main" aria-label="Invoice details">
        <section className="invoice-paper invoice-summary-paper">
          <div className="invoice-paper-heading">
            <div className="invoice-document-identity">
              <h2><bdi>Invoice {documentNumber}</bdi></h2>
              <span className="invoice-status" data-status={status}>{status}</span>
            </div>
            <div className="invoice-paper-tools">
              <button type="button" aria-label="Print invoice" title="Print invoice" onClick={() => window.print()}>
                <Printer size={19} aria-hidden="true" />
              </button>
              <button type="button" aria-label="Download invoice PDF" title="Download invoice PDF"
                onClick={() => {
                  setPdfError("");
                  downloadInvoice(i).catch(() => setPdfError("PDF download failed. Use Print to save a PDF."));
                }}>
                <Download size={19} aria-hidden="true" />
              </button>
            </div>
          </div>
          {i.title && <p className="invoice-document-title">{i.title}</p>}
          <div className="invoice-document-brand">
            {design.showLogo !== false && (
              <img
                src={logo}
                alt=""
              />
            )}
            <div>
              <span className="invoice-metadata-label">From</span>
              <strong>{studioName}</strong>
              {i.studio?.address && <span className="invoice-issuer-address">{i.studio.address}</span>}
              <div className="invoice-issuer-contact">
                {i.studio?.email && <span>{i.studio.email}</span>}
                {i.studio?.phone && <span>{i.studio.phone}</span>}
                {i.studio?.website && <span>{i.studio.website}</span>}
                {i.studio?.taxId && <span>GSTIN / Tax ID: {i.studio.taxId}</span>}
              </div>
            </div>
          </div>
          <div className="invoice-document-meta">
            <div>
              <span className="invoice-metadata-label">Billed to</span><strong>{i.clientName}</strong>
              {i.clientAddress && (
                <span className="invoice-billing-address">
                  {i.clientAddress}
                </span>
              )}
            </div>
            <div>
              <span className="invoice-metadata-label">Issue date</span><strong>{date(i.invoiceDate)}</strong>
            </div>
            {i.dueDate && <div><span className="invoice-metadata-label">Final due date</span><strong>{date(i.dueDate)}</strong></div>}
          </div>
          {pdfError && <p role="alert">{pdfError}</p>}
          {!cancelled && outstanding > 0 && (
            <div className="invoice-payment-callout">
              <div><span>Amount due</span><strong>{money(outstanding)}</strong></div>
              <button type="button" className="invoice-pay-now" onClick={onMakePayment || (() => payment.open())}>
                {actionLabel}
              </button>
            </div>
          )}
        </section>
        <section className="invoice-paper invoice-items-paper">
          <h2>Items</h2>
          <div className="invoice-table-wrap">
            <table className="invoice-document-table" aria-label="Invoice items" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">Item</th>
                  <th role="columnheader" scope="col">Quantity</th>
                  <th role="columnheader" scope="col">Unit price</th>
                  <th role="columnheader" scope="col">Amount</th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {items.map((r, index) => (
                  <tr key={index} role="row">
                    <td role="cell">
                      <strong>{r.title || "Service"}</strong>
                      <span className="invoice-compact-item-rate" aria-hidden="true">{r.quantity} × {money(r.unitPricePaise / 100)}</span>
                      {r.description && <p>{r.description}</p>}
                    </td>
                    <td role="cell">{r.quantity}</td>
                    <td role="cell"><bdi>{money(r.unitPricePaise / 100)}</bdi></td>
                    <td role="cell"><bdi>{money((r.quantity * r.unitPricePaise) / 100)}</bdi></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <dl className="invoice-document-totals">
            <dt>Subtotal</dt>
            <dd>
              {money(
                items.reduce(
                  (s, r) => s + (r.quantity * r.unitPricePaise) / 100,
                  0,
                ),
              )}
            </dd>
            <dt>Discount</dt>
            <dd>{Number(i.discount) > 0 ? "−" : ""}{money(i.discount)}</dd>
            {!!i.taxAmount && (
              <>
                <dt>Tax ({Number(i.taxRateBps || 0) / 100}%)</dt>
                <dd>{money(i.taxAmount)}</dd>
              </>
            )}
            {!!i.extraCharges && (
              <>
                <dt>Extra charges</dt>
                <dd>{money(i.extraCharges)}</dd>
              </>
            )}
            <dt>Total</dt>
            <dd>{money(i.total)}</dd>
            <dt>Paid</dt>
            <dd>{money(paid)}</dd>
            <dt>
              <strong>Amount due</strong>
            </dt>
            <dd>
              <strong>{money(outstanding)}</strong>
            </dd>
          </dl>
          {i.notes && (
            <div className="invoice-document-note">
              <h3>Notes</h3>
              <p>{i.notes}</p>
            </div>
          )}
          {i.terms && (
            <div className="invoice-document-note">
              <h3>Terms</h3>
              <p>{i.terms}</p>
            </div>
          )}
        </section>
        {i.paymentScheduleEnabled && (
          <section className="invoice-paper invoice-schedule-paper">
            <h2>Payment schedule</h2>
            <div className="invoice-table-wrap">
              <table className="invoice-document-table is-schedule" aria-label="Payment schedule" role="table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">Payment</th>
                    <th role="columnheader" scope="col">Amount</th>
                    <th role="columnheader" scope="col">Due date</th>
                    <th role="columnheader" scope="col">Status</th>
                  </tr>
                </thead>
                <tbody role="rowgroup">
                  {payments.map((p, index) => (
                    <tr key={index} role="row">
                      <td role="cell">
                        {p.label || `${index + 1} of ${payments.length}`}
                      </td>
                      <td role="cell"><span className="client-document-cell-label" aria-hidden="true">Amount</span>{money(p.amountPaise / 100)}</td>
                      <td role="cell"><span className="client-document-cell-label" aria-hidden="true">Due date</span>{date(p.dueDate)}</td>
                      <td role="cell">
                        <span className="client-document-cell-label" aria-hidden="true">Status</span>
                        <span className="invoice-status" data-status={p.remaining === 0 ? "Paid" : p.remaining < p.amountPaise ? "Part paid" : "Unpaid"}>
                          {p.remaining === 0
                            ? "Paid"
                            : p.remaining < p.amountPaise
                              ? "Part paid"
                              : "Unpaid"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
        <footer>
          {studioName}
          {i.studio?.email && (
            <a href={`mailto:${i.studio.email}`}>{i.studio.email}</a>
          )}
        </footer>
      </DocumentBody>
      {payment.dialog && <ClientPaymentDialog {...payment.dialog} />}
    </div>
  );
}
export default function PublicInvoice() {
  const { token } = useParams();
  const [state, setState] = useState({});
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshInvoice = useCallback(() => setRefreshKey(key => key + 1), []);
  const endpoint = `${API_BASE_URL}/api/public-invoices/${token}`;
  usePhoneDocumentTheme(true, 'light', '#f3f3f5');
  useEffect(() => {
    if (!IS_COMMERCIAL_DEPLOYMENT) return;
    const previous = document.title;
    document.title = 'Your invoice · Studio X OS';
    return () => { document.title = previous; };
  }, []);
  useEffect(() => {
    let active = true;
    axios
      .get(endpoint)
      .then((r) => {
        if (active) setState({ invoice: r.data, token });
      })
      .catch((e) => {
        if (active)
          setState({
            token,
            error:
              e.response?.data?.error ||
              "Unable to load this invoice. Please retry.",
          });
      });
    return () => {
      active = false;
    };
  }, [token, endpoint, refreshKey]);
  return state.token === token && state.invoice ? (
    <InvoiceDocument key={token} invoice={state.invoice} paymentEndpoint={endpoint} onPaymentVerified={refreshInvoice} />
  ) : (
    <div className={`invoice-public-loading${IS_COMMERCIAL_DEPLOYMENT ? " studio-client-glass" : ""}`}>
      <h1>Your invoice</h1>
      {state.token === token && state.error
        ? <p role="alert">{state.error}</p>
        : <p role="status">Loading your invoice…</p>}
    </div>
  );
}
