import { useEffect, useState } from "react";
import { TEAM_ALPHA_LOGO } from "../utils/branding";
import { Link, useLocation, useParams } from "react-router-dom";
import axios from "axios";
import { ArrowLeft, CheckCircle2, Printer } from "lucide-react";
import { API_BASE_URL } from "../utils/apiConfig";
import { resolveStudioImage } from '../utils/settingsDefaults';
import { workspaceRequest } from "../admin/components/operations/workspaceData";
import StudioProductBrand from "../components/StudioProductBrand";
import QuoteAlbumOptions from "../components/QuoteAlbumOptions";
import QuoteDeliverables from "../components/QuoteDeliverables";
import { documentAccentInk } from "../utils/documentAccent";
import { quoteWallpaperStyle } from "../utils/quoteWallpapers";
import "./sharedQuotation.css";
import "./studioClientGlass.css";
import { IS_COMMERCIAL_DEPLOYMENT } from "../saas/release";
import ClientProjectWorkspace from "./ClientProjectWorkspace";
import "./clientSmartLinkDocuments.css";
import "./clientDocumentLayout.css";
import "./ownerQuotePreview.css";
import "./clientPhoneDocuments.css";
import "./quotationDocument.css";
import "./quoteChangeRequest.css";
import usePhoneDocumentTheme from "./usePhoneDocumentTheme";
const money = (v) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
  }).format((v || 0) / 100);
const date = (v) =>
  v
    ? new Date(v).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Asia/Kolkata",
      })
    : "—";
function WhatsAppApproval({ quote, token, busy, accept }) {
  const [acceptedBy, setName] = useState('');
  const [consent, setConsent] = useState(false);
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const ready = consent && acceptedBy.trim() && !busy && !sending;
  useEffect(() => {
    if (!wait) return;
    const timer = setTimeout(() => setWait(seconds => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  const request = async () => {
    if (wait || !ready) return;
    setSending(true);
    setError('');
    setCode('');
    try {
      await axios.post(API_BASE_URL + '/api/quotes/' + token + '/approval-code', {
        revision: quote.revision, acceptedBy: acceptedBy.trim(), consent, requestWhatsApp: true,
      });
      setSent(true);
      setWait(60);
    } catch (err) {
      setError(err.response?.data?.error || 'We could not send the code. Please contact the studio.');
    } finally { setSending(false); }
  };
  return <form className="sq-change-form sq-approval" onSubmit={event => {
    event.preventDefault();
    if (ready && sent && code.length === 6) accept({ acceptedBy: acceptedBy.trim(), consent, code });
  }}>
    <label>Full name
      <input required disabled={busy || sending} maxLength={120} autoComplete="name" value={acceptedBy}
        onChange={event => { setName(event.target.value); setCode(''); setSent(false); }} />
    </label>
    <label className="sq-approval-consent"><input type="checkbox" checked={consent} required disabled={busy || sending}
      onChange={event => setConsent(event.target.checked)} />{quote.verificationConsent}</label>
    <p>Request a six-digit WhatsApp code at the number you gave the studio. Use the same name when accepting. Never share your code.</p>
    <button type="button" disabled={!ready || wait > 0} onClick={request}>
      {sending ? 'Sending…' : wait ? 'Resend in ' + wait + 's' : sent ? 'Resend WhatsApp code' : 'Send my WhatsApp code'}
    </button>
    {!sent && ready && <button type="button" onClick={() => setSent(true)}>I already have a code</button>}
    {sent && <>
      <p role="status">Use the latest code within five minutes of requesting it.</p>
      <label>WhatsApp code<input inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" maxLength={6}
        disabled={busy || sending} value={code} required onChange={event => setCode(event.target.value.replace(/\D/g, ''))} /></label>
      <button type="submit" disabled={!ready || code.length !== 6}>{busy ? 'Accepting…' : 'Accept quote'}</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </form>;
}

function QuoteDecision({ quote, token, preview, busy, accept, onRequested }) {
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const submit = async event => {
    event.preventDefault();
    if (sending || !message.trim()) return;
    setSending(true);
    setError('');
    try {
      await axios.post(API_BASE_URL + '/api/quotes/' + token + '/request-changes',
        { revision: quote.revision, message: message.trim() });
      setEditing(false);
      setMessage('');
      onRequested();
    } catch (err) {
      setError(err.response?.data?.error || 'We could not confirm your request. Try sending the same note again.');
    } finally {
      setSending(false);
    }
  };
  if (editing) return <form className="sq-change-form" onSubmit={submit}>
    <label htmlFor="quote-request-note">What would you like to change?</label>
    <p id="quote-request-hint">Include all changes in one note for this version. Sending it leaves the price and terms unchanged.</p>
    <textarea autoFocus id="quote-request-note" aria-describedby="quote-request-hint" required
      placeholder="For example, could you add one more hour of coverage?" rows={4} maxLength={1200}
      disabled={sending} value={message} onChange={event => setMessage(event.target.value)} />
    <small>{message.length} / 1,200</small>
    {error && <p role="alert">{error}</p>}
    <div>
      <button type="button" disabled={sending} onClick={() => { setEditing(false); setError(''); }}>Cancel</button>
      <button type="submit" disabled={sending || !message.trim()}>{sending ? 'Sending…' : 'Send request'}</button>
    </div>
  </form>;
  return <div className="sq-accept">
    {quote.changeRequested && !preview ? <p role="status" className="sq-change-received">
      <strong>Change request sent</strong>
      Your studio has your note. Accepting now confirms the current quote without the requested changes.
    </p> : !quote.whatsappVerification && <p>By selecting Accept Quote, you agree to the services, total and terms above.</p>}
    {quote.whatsappVerification && !preview
      ? <WhatsAppApproval quote={quote} token={token} busy={busy} accept={accept} />
      : <button type="button" disabled={preview || busy} onClick={() => accept()}>
          {busy ? 'RECORDING ACCEPTANCE…' : 'ACCEPT QUOTE'}
        </button>}
    {!preview && quote.canRequestChanges && !quote.changeRequested &&
      <button type="button" className="sq-change-open" disabled={busy} onClick={() => setEditing(true)}>Request changes</button>}
  </div>;
}

export default function SharedQuotation() {
  const { state } = useLocation();
  const { token, id } = useParams(),
    key = token || id;
  const [data, setData] = useState(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [now, setNow] = useState(() => Date.now());
  const quote = data?.requestKey === key ? data : null,
    preview = !!id;
  usePhoneDocumentTheme(preview || !quote, 'dark', preview ? '#132725' : '#09090a');
  const pageTitle = preview ? 'Quotation preview' : quote?.status === 'Accepted' ? 'Client Smart Link' : 'Your quotation';
  useEffect(() => {
    if (!IS_COMMERCIAL_DEPLOYMENT) return;
    const previous = document.title;
    document.title = pageTitle + ' · Studio X OS';
    return () => { document.title = previous; };
  }, [pageTitle]);
  useEffect(() => {
    let active = true;
    const request = preview
      ? workspaceRequest("get", `/api/studio/quotations/${id}/preview`)
      : axios.get(`${API_BASE_URL}/api/quotes/${token}`).then((r) => r.data);
    request
      .then((q) => {
        if (active) {
          setNow(Date.now());
          setData({ ...q, requestKey: key });
          setError("");
        }
      })
      .catch((e) => {
        if (active)
          setError(
            e.response?.data?.error ||
              "This quotation is unavailable. Please contact the studio.",
          );
      });
    return () => {
      active = false;
    };
  }, [token, id, key, preview]);
  useEffect(() => {
    if (!quote?.expiresAt || quote.expiryEnabled === false || quote.status !== 'Sent') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [quote?.expiresAt, quote?.expiryEnabled, quote?.status]);
  const expired =
    quote &&
    (quote.status === "Expired" || (quote.status !== "Accepted" &&
    quote.expiryEnabled !== false &&
    quote.expiresAt &&
    now >= Date.parse(quote.expiresAt)));
  const accept = async verification => {
    if (preview || busy || expired) return;
    setBusy(true);
    setError("");
    try {
      const { data: q } = await axios.post(
        `${API_BASE_URL}/api/quotes/${token}/accept`,
        {
          acceptedBy: quote.acceptedBy || quote.clientName,
          consent: true,
          revision: quote.revision,
          ...verification,
        },
      );
      setData({ ...q, requestKey: key });
    } catch (e) {
      setError(
        e.response?.data?.error ||
          "Unable to record acceptance. Please retry safely.",
      );
    } finally {
      setBusy(false);
    }
  };
  const remaining = quote?.expiresAt
    ? Math.max(0, Date.parse(quote.expiresAt) - now)
    : 0;
  const accent = /^#[a-f\d]{6}$/i.test(quote?.design?.colorTheme || "")
    ? quote.design.colorTheme
    : "#202622";
  const style = quote
    ? {
        "--quote-accent": accent,
        "--quote-accent-ink": documentAccentInk(accent),
        fontFamily:
          quote.design?.fontTheme === "classic"
            ? "Georgia, serif"
            : quote.design?.fontTheme === "editorial"
              ? "Palatino, Georgia, serif"
              : "var(--client-document-modern-font, Inter, Arial, sans-serif)",
      }
    : {};
  const surface = preview ? " sq-owner-preview" : IS_COMMERCIAL_DEPLOYMENT ? " studio-client-glass" : "";
  const status = expired ? "Expired" : quote?.status === "Sent" ? "Open" : quote?.status || "Open";
  const returnSearch = new URLSearchParams(typeof state?.registerSearch === "string" ? state.registerSearch : "");
  const editorSearch = new URLSearchParams();
  if (preview) {
    editorSearch.set("quote", id);
    for (const key of ["status", "search", "sort"]) {
      if (returnSearch.has(key)) editorSearch.set(key, returnSearch.get(key));
    }
  }
  const DocumentBody = preview ? "main" : "section";
  const quotationDocument = (
    <div className={`shared-quotation sq-document${surface}`} style={style}>
      <meta name="robots" content="noindex,nofollow" />
      <meta name="referrer" content="no-referrer" />
      {preview && (
        <nav className="sq-owner-banner" aria-label="Owner preview">
          <Link className="sq-preview-return" to={{ pathname: "/admin/quotations", search: "?" + editorSearch.toString() }} replace>
            <ArrowLeft size={16} aria-hidden="true" /> Back to quote
          </Link>
          <div className="sq-owner-banner-description"><strong>Owner preview</strong><span>Acceptance is disabled.</span></div>
        </nav>
      )}
      {!quote ? (
        <main className={preview ? "sq-preview-state" : IS_COMMERCIAL_DEPLOYMENT ? "sq-smart-link-state" : "sq-loading"}>
          {IS_COMMERCIAL_DEPLOYMENT && <StudioProductBrand tone={preview ? "light" : "inverse"} />}
          <h1>Your quotation</h1>
          <p role={error ? "alert" : "status"}>{error || "Loading your quote…"}</p>
          {error && !preview && IS_COMMERCIAL_DEPLOYMENT && (
            <button type="button" onClick={() => window.location.reload()}>Try again</button>
          )}
        </main>
      ) : (
        <>
          <header className="sq-hero" style={preview || !IS_COMMERCIAL_DEPLOYMENT ? quoteWallpaperStyle(quote.design?.coverImage) : undefined}>
            <div className="sq-hero-brand">
              <img src={resolveStudioImage(quote.studio.logoUrl || TEAM_ALPHA_LOGO, API_BASE_URL)} alt="" />
              <strong>{quote.studio.name}</strong>
            </div>
            <div className="sq-hero-content">
              <h1>Hi {quote.clientName.split(" ")[0]},</h1>
              <p>
                {quote.status === "Accepted"
                  ? "Thank you. Your quote has been accepted."
                  : expired
                    ? "This quote has expired."
                      : quote.expiryEnabled !== false && quote.validUntil
                      ? `Please review and accept this quote by ${date(quote.validUntil)}.`
                      : "Please review and accept your quote."}
              </p>
              {!preview && !expired &&
                quote.status !== "Accepted" &&
                quote.expiryEnabled !== false &&
                quote.expiresAt && (
                  <small>
                    {Math.floor(remaining / 86400000)} days ·{" "}
                    {Math.floor(remaining / 3600000) % 24} hours remaining · 11:59
                    PM IST
                  </small>
                )}
            </div>
          </header>
          <DocumentBody aria-label={preview ? undefined : "Quotation details"}>
            <section className="sq-paper sq-summary">
              <div className="sq-document-header">
                <div className="sq-document-identity">
                  <h2><bdi>Quote #{quote.documentNumber || quote._id.slice(-6).toUpperCase()}</bdi></h2>
                  <span className="sq-document-status" data-status={status}>{status}</span>
                </div>
                <div>
                  <button
                    type="button"
                    aria-label={preview ? "Print or save PDF" : "Print or save quote as PDF"}
                    title="Print or save quote as PDF"
                    onClick={() => window.print()}
                  >
                    <Printer size={19} aria-hidden="true" />
                    {preview && <span className="sq-print-label">Print or save PDF</span>}
                  </button>
                </div>
              </div>
              {quote.title && <p className="sq-document-title">{quote.title}</p>}
              <div className="sq-meta">
                <div>
                  FROM<strong>{quote.studio.name}</strong>
                  {quote.studio.address && <small>{quote.studio.address}</small>}
                  {quote.studio.taxId && <small>GSTIN: {quote.studio.taxId}</small>}
                </div>
                <div>
                  TO<strong>{quote.clientName}</strong>
                </div>
                <div>
                  QUOTE DATE
                  <strong>{date(quote.issueDate || quote.createdAt)}</strong>
                </div>
                <div>
                  EXPIRES
                  <strong>
                    {quote.expiryEnabled === false
                      ? "No expiry"
                      : date(quote.validUntil)}
                  </strong>
                </div>
              </div>
            </section>
            <section className="sq-paper sq-item-paper">
              <h2>Items</h2>
              <div className="sq-table">
                <table aria-label="Quotation items" role="table">
                  <thead role="rowgroup">
                    <tr role="row">
                      <th role="columnheader" scope="col">Item</th>
                      <th role="columnheader" scope="col">Quantity</th>
                      <th role="columnheader" scope="col">Unit price</th>
                      <th role="columnheader" scope="col">Amount</th>
                    </tr>
                  </thead>
                  <tbody role="rowgroup">
                    {quote.items.map((i, n) => {
                      const [firstLine, ...otherLines] = (i.description || "").split("\n");
                      const description = i.title ? i.description : otherLines.join("\n");
                      return <tr key={n} role="row">
                        <td role="cell">
                          <strong>{i.title || firstLine}</strong>
                          <span className="sq-compact-item-rate" aria-hidden="true">
                            {i.quantity} × {money(i.unitPricePaise)}
                          </span>
                          {description && <p>{description}</p>}
                        </td>
                        <td role="cell">{i.quantity}</td>
                        <td role="cell"><bdi>{money(i.unitPricePaise)}</bdi></td>
                        <td role="cell"><bdi>{money(i.quantity * i.unitPricePaise)}</bdi></td>
                      </tr>;
                    })}
                  </tbody>
                </table>
              </div>
              <dl>
                <dt>Subtotal</dt>
                <dd>{money(quote.subtotalPaise)}</dd>
                <dt>
                  Discount
                  {quote.discountType === "percent"
                    ? ` (${quote.discountValue}%)`
                    : ""}
                </dt>
                <dd>{quote.discountPaise > 0 ? "− " : ""}{money(quote.discountPaise)}</dd>
                {quote.taxPaise > 0 && (
                  <>
                    <dt>Tax ({quote.taxRateBps / 100}%)</dt>
                    <dd>{money(quote.taxPaise)}</dd>
                  </>
                )}
                <dt>Total</dt>
                <dd>
                  <strong>{money(quote.totalPaise)}</strong>
                </dd>
              </dl>
              <QuoteDeliverables value={quote.softCopyDeliverables} />
              <QuoteAlbumOptions value={quote.albumOptions} />
              {(quote.notes || quote.terms) && (
                <div className="sq-notes">
                  <h3>{quote.notes ? "Notes" : "Terms"}</h3>
                  <p>{quote.notes || quote.terms}</p>
                  {quote.notes && quote.terms && (
                    <>
                      <h3>Terms</h3>
                      <p>{quote.terms}</p>
                    </>
                  )}
                </div>
              )}
              {error && <p role="alert">{error}</p>}
              {quote.status === "Accepted" ? (
                <div className="sq-acceptance">
                  <CheckCircle2 size={22} />
                  <p>
                    Accepted by {quote.acceptedBy} on {date(quote.acceptedAt)}.
                  </p>
                  {!quote.whatsappVerification && quote.autoCreateInvoice !== false && !quote.invoiceReady && (
                    <button onClick={() => accept()} disabled={preview || busy}>
                      Finish invoice generation
                    </button>
                  )}
                </div>
              ) : expired ? (
                <p className="sq-expired">
                  Acceptance has closed. Please contact the studio for an
                  updated quote.
                </p>
              ) : (
                <QuoteDecision key={key} quote={quote} token={token} preview={preview} busy={busy} accept={accept}
                  onRequested={() => setData(current => current?.requestKey === key ? { ...current, changeRequested: true } : current)} />
              )}
            </section>
          </DocumentBody>
          <footer>
            {IS_COMMERCIAL_DEPLOYMENT ? quote.studio.name : "TEAM ALPHA · STUDIO OS"}
            {quote.studio.email && (
              <a href={`mailto:${quote.studio.email}`}>{quote.studio.email}</a>
            )}
          </footer>
        </>
      )}
    </div>
  );
  return quote && !preview ? (
    <ClientProjectWorkspace key={token} token={token} quote={quote}>
      {quotationDocument}
    </ClientProjectWorkspace>
  ) : (
    quotationDocument
  );
}
