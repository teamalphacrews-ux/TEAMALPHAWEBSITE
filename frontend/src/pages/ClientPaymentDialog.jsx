import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Building2, Copy, LockKeyhole, Mail, Smartphone, X } from 'lucide-react';
import { paymentOptions, upiAppLinks } from '../utils/clientPayment';
import './clientPaymentDialog.css';

const reasonText = {
  invoice_unavailable: 'Payment options become available after the studio issues your invoice.',
  currency_unsupported: 'Online payment options are currently available for INR invoices. Contact your studio to arrange payment in this invoice’s currency.',
  balance_unavailable: 'Your invoice balance could not be confirmed. Refresh the invoice or contact your studio before making a payment.',
  paid_in_full: 'There is no remaining balance on this invoice.',
  invalid_amount: 'This payment amount is unavailable. Close this window and choose a scheduled payment, or contact your studio.',
  amount_exceeds_balance: 'This amount exceeds the remaining invoice balance. Refresh the invoice before making a payment.',
  instalment_changed: 'The amount due for this instalment has changed. Close this window and check the updated schedule before paying.',
  next_payment_only: 'Razorpay tests are available for the next instalment or full balance of at least ₹1. Close this window and use Make payment above the schedule.',
  payment_methods_unavailable: 'Your studio has not added payment details to this invoice yet. Contact the studio to arrange your payment.',
};
const displayMoney = (paise, currency) => {
  if (!Number.isSafeInteger(paise) || paise < 0 || !/^[A-Z]{3}$/.test(currency || '')) return 'Amount unavailable';
  try { return new Intl.NumberFormat('en-IN', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(paise / 100); }
  catch { return 'Amount unavailable'; }
};

const checkoutMessage = {
  starting: 'Preparing your test order…',
  open: 'Complete the test in Razorpay.',
  verifying: 'Checking your payment with the server…',
  pending: 'Waiting for test payment confirmation. We’ll retry briefly. You can also check here without paying again.',
  verified: 'Test payment verified. No real money was transferred.',
  unverified: 'We could not verify this payment. Refresh the invoice or contact your studio before trying again.',
  failed: 'Checkout could not be completed. Check your connection and refresh the invoice before retrying.',
  cancelled: 'Test checkout closed. No payment was confirmed.',
};
export default function ClientPaymentDialog({
  invoice, onClose: close, amountPaise, rowNumber, theme = 'daylight', preview, allowCheckout,
  isGatewayOpen, checkout, direct, credited, startTest, trackTransfer, clearTransfer, refresh,
}) {
  const id = useId(), panelRef = useRef(null), titleRef = useRef(null), manualRef = useRef(null), mountedRef = useRef(false);
  const [copyResult, setCopyResult] = useState(null);
  const [fullBalance, setFullBalance] = useState(false);
  const options = paymentOptions(invoice, { amountPaise, rowNumber, allowCheckout, fullBalance });
  const busy = ['starting', 'open', 'verifying'].includes(checkout.status);
  const pending = checkout.status === 'pending', verified = checkout.status === 'verified';
  const unverified = checkout.status === 'unverified';
  const locked = busy || pending || verified || unverified || direct;
  const showTest = !direct && (options.razorpayTest || options.canChooseBalance || locked);
  const amount = locked ? checkout.amountPaise : options.amountPaise;
  const available = options.available === true;
  const upiLinks = upiAppLinks(options.upiUrl, { preview });
  const iosApps = upiLinks.length > 1;
  const bankDetails = available && typeof options.bankDetails === 'string' ? options.bankDetails.trim() : '';
  const upiId = available && typeof options.upiId === 'string' ? options.upiId : '';
  const email = typeof invoice?.studio?.email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(invoice.studio.email) ? invoice.studio.email : '';
  const paid = options.reason === 'paid_in_full';
  const showManual = !locked && Boolean(upiId || bankDetails);
  const instructions = typeof invoice?.studio?.paymentInstructions === 'string' ? invoice.studio.paymentInstructions.trim() : '';
  // A Smart Link can refresh while this dialog is open. Never keep offering
  // a previously copied destination after it has changed or been removed.
  const copyValues = { 'UPI ID': upiId, 'Bank details': bankDetails, 'Invoice reference': options.reference };
  const currentCopy = copyResult && copyValues[copyResult.label] === copyResult.text ? copyResult : null;
  const manual = currentCopy?.manual ? currentCopy : null;
  const startCheckout = () => {
    if (!options.razorpayTest && !pending) return;
    setCopyResult(null);
    startTest(amount, options.payee);
  };
  const reviewTransfer = status => {
    setCopyResult(null);
    trackTransfer(amount, status);
  };
  useEffect(() => {
    mountedRef.current = true;
    const panel = panelRef.current, previous = document.activeElement, previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const isTopmost = () => [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(element => element.getClientRects().length).at(-1) === panel;
    const focusables = () => [...panel.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]')].filter(element => element.getClientRects().length && !element.closest('[hidden]'));
    titleRef.current?.focus();
    const keydown = event => {
      if (isGatewayOpen() || !isTopmost()) return;
      if (event.key === 'Escape') { event.preventDefault(); close(); return; }
      if (event.key !== 'Tab') return;
      const elements = focusables(), first = elements[0], last = elements.at(-1);
      if (!first) { event.preventDefault(); panel.focus(); }
      else if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement) || document.activeElement === titleRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) { event.preventDefault(); first.focus(); }
    };
    const focusin = event => { if (!isGatewayOpen() && isTopmost() && !panel.contains(event.target)) (focusables()[0] || panel).focus(); };
    document.addEventListener('keydown', keydown);
    document.addEventListener('focusin', focusin);
    return () => {
      mountedRef.current = false;
      document.removeEventListener('keydown', keydown);
      document.removeEventListener('focusin', focusin);
      document.body.style.overflow = previousOverflow;
      if (previous?.isConnected) previous.focus();
    };
  }, [close, isGatewayOpen]);
  useEffect(() => {
    // Crediting a transfer or returning to options removes the focused button.
    if (!busy && !pending && (checkout.status || document.activeElement === document.body)) {
      titleRef.current?.focus();
    }
  }, [checkout.status, busy, pending, credited]);
  useEffect(() => { if (manual) { manualRef.current?.focus(); manualRef.current?.select(); } }, [manual]);
  const copy = async label => {
    const text = copyValues[label];
    if (!text) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      if (mountedRef.current) setCopyResult({ text, label });
    } catch {
      if (mountedRef.current) setCopyResult({ text, label, manual: true });
    }
  };
  const handoff = checkout.status === 'handoff';
  const title = direct ? (credited ? 'Invoice updated' : handoff ? 'Check your UPI app' : 'Awaiting studio confirmation') :
    verified ? 'Test payment verified' : pending ? 'Test payment pending' : showTest ? 'Payment options' : paid ? 'Your invoice is settled' :
    preview ? 'Payment instructions' : available ? 'Make a payment' : 'Payment options unavailable';
  const description = direct ? (credited ? 'Your studio has updated the amount received. Review the latest invoice before making another payment.' :
    'Only the studio can confirm a direct transfer. If your account was debited or the transfer is pending, do not pay again.') :
    showTest ? 'Razorpay is in test mode. A successful test updates this invoice without moving real money.' :
    available ? (preview ? 'Review the saved payment details displayed to your client.' : 'Use the studio’s saved details to pay in your UPI or banking app.') :
    reasonText[options.reason] || 'Payment details are unavailable. Contact your studio before making a payment.';
  return createPortal(<div className="cmp-payment-overlay" data-theme={theme} onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <section className="cmp-payment-dialog" data-payment-state={paid ? "settled" : locked ? "review" : available ? "ready" : "unavailable"} ref={panelRef} role="dialog" aria-modal="true" aria-labelledby={id + '-title'} aria-describedby={id + '-description'} tabIndex={-1}>
      <header className="cmp-payment-header">
        <div><h2 id={id + '-title'} ref={titleRef} tabIndex={-1}>{title}</h2></div>
        <button type="button" className="cmp-payment-close" aria-label="Close payment options" disabled={busy} onClick={close}><X size={20} /></button>
      </header>
      <div className="cmp-payment-body">
        <p id={id + '-description'} className="cmp-payment-description">{description}</p>
        {options.canChooseBalance && !locked && (
          <div className="cmp-payment-choice" role="group" aria-label="Choose payment amount">
            <button type="button" aria-pressed={!fullBalance} onClick={() => setFullBalance(false)}>Next instalment</button>
            <button type="button" aria-pressed={fullBalance} onClick={() => setFullBalance(true)}>Full balance</button>
          </div>
        )}
        <section className="cmp-payment-summary" aria-label="Payment details">
          <div><span>Pay to</span><strong>{options.payee || invoice?.studio?.name || 'Your studio'}</strong></div>
          <div className="cmp-payment-amount" aria-live="polite">
            <span>{direct ? 'Transfer amount' : locked ? 'Test amount' : paid ? 'Balance remaining' : 'For this payment'}</span>
            <strong>{displayMoney(paid && !locked ? options.balancePaise : amount, invoice?.currency)}</strong>
          </div>
          {options.reference && <div className="cmp-payment-reference"><span>Invoice reference</span><strong>{options.reference}</strong><button type="button" className="cmp-payment-copy" aria-label="Copy invoice reference" onClick={() => copy('Invoice reference')}><Copy size={15} /></button></div>}
        </section>
        {direct && <section className="cmp-payment-review" aria-label="Direct transfer status">
          {credited ? <p role="status">Balance remaining · {displayMoney(options.balancePaise, invoice?.currency)}</p> : <>
            <p role="status">This page does not notify the studio. If you paid, share your invoice reference, amount, payment date and bank transaction ID with the studio. Never share your PIN or OTP.</p>
            {email && <a className="cmp-payment-action" href={'mailto:' + encodeURIComponent(email)}><Mail size={16} />Contact studio</a>}
            {refresh && <button type="button" className="cmp-payment-action cmp-payment-secondary" onClick={refresh}>Refresh invoice balance</button>}
            <button type="button" className="cmp-payment-action cmp-payment-secondary" onClick={clearTransfer}>I haven’t paid · Return to options</button>
          </>}
        </section>}
        {showTest && <section className="cmp-payment-checkout" aria-label="Razorpay test checkout">
          {!options.razorpayTest && !locked ? <p className="cmp-payment-feedback">Razorpay requires at least ₹1. Select Full balance to test checkout.</p> :
          !verified && !unverified && <button type="button" className="cmp-payment-action" disabled={busy} onClick={startCheckout}>
            {busy ? 'Please wait…' : pending ? 'Check payment status' : 'Test with Razorpay'}
            {!busy && !pending && <ArrowUpRight size={16} />}
          </button>}
          <p className="cmp-payment-feedback" role="status">{checkoutMessage[checkout.status]}</p>
        </section>}
        {showManual && <>
          {!preview && <div className="cmp-payment-direct">
            <h3>Direct transfers</h3>
            <p>These methods transfer real money. If you already paid, check with your studio before paying again.</p>
            <button type="button" className="cmp-payment-action cmp-payment-secondary" onClick={() => reviewTransfer('transfer')}>I’ve already transferred</button>
          </div>}
          <div className="cmp-payment-methods">
            {upiId && <section className="cmp-payment-method" aria-labelledby={id + '-upi'}>
              <div className="cmp-payment-method-heading">
                <span className="cmp-payment-method-icon"><Smartphone size={19} /></span>
                <div><h3 id={id + '-upi'}>UPI{iosApps && ' · Real transfer'}</h3><p>{iosApps ? 'Choose an installed app to pay your studio.' : 'PhonePe, Google Pay or another UPI app.'}</p></div>
              </div>
              <div className="cmp-payment-copy-row"><code>{upiId}</code><button type="button" className="cmp-payment-copy" aria-label="Copy UPI ID" onClick={() => copy('UPI ID')}><Copy size={16} /></button></div>
              {upiLinks.length > 0 && <div className="cmp-payment-apps">
                {upiLinks.map(link => <a key={link.label} className={showTest ? 'cmp-payment-action cmp-payment-secondary' : 'cmp-payment-action'} href={link.url} onClick={() => reviewTransfer('handoff')} aria-describedby={id + '-verify'}>
                  {link.label}{showTest && !iosApps && ' · Real transfer'}<ArrowUpRight size={16} />
                </a>)}
              </div>}
              {!preview && <p className="cmp-payment-help">{iosApps ? 'Return here after paying. If the app does not open, copy the UPI ID into your payment app.' : 'Open on a phone with a UPI app installed, or copy the UPI ID into your payment app.'}</p>}
            </section>}
            {bankDetails && <section className="cmp-payment-method" aria-labelledby={id + '-bank'}>
              <div className="cmp-payment-method-heading">
                <span className="cmp-payment-method-icon"><Building2 size={19} /></span>
                <div><h3 id={id + '-bank'}>Bank transfer</h3><p>Use these details in your banking app.</p></div>
              </div>
              <pre className="cmp-payment-bank-details">{bankDetails}</pre>
              <button type="button" className="cmp-payment-action cmp-payment-secondary" onClick={() => copy('Bank details')}><Copy size={15} />Copy bank details</button>
              {options.reference && <p className="cmp-payment-help">Use {options.reference} as the transfer reference.</p>}
            </section>}
          </div>
          {instructions && <p className="cmp-payment-help cmp-payment-instructions">{instructions}</p>}
          {!preview && <div className="cmp-payment-note" id={id + '-verify'}><LockKeyhole size={16} /><p>Confirm the payee name in your payment or banking app before paying. Your receipt and balance update after the studio confirms the payment.</p></div>}
        </>}
        {!direct && ((!available && !showTest && !paid) || unverified) && email && <div className="cmp-payment-unavailable"><a className="cmp-payment-action cmp-payment-secondary" href={'mailto:' + encodeURIComponent(email)}><Mail size={16} />Contact studio</a></div>}
        {manual && <div className="cmp-payment-manual"><label htmlFor={id + '-manual'}>Copy {manual.label.toLowerCase()}<textarea id={id + '-manual'} ref={manualRef} readOnly value={manual.text} rows={manual.label === 'Bank details' ? 5 : 2} onFocus={event => event.currentTarget.select()} /></label><p>Select the text, then use your device’s Copy action.</p></div>}
        <p className="cmp-payment-feedback" role="status" aria-live="polite">
          {manual ? 'Select and copy the ' + manual.label.toLowerCase() + ' below.' : currentCopy && currentCopy.label + ' copied.'}
        </p>
      </div>
      <footer className="cmp-payment-footer">
        <span>{preview ? 'Owner preview' : showTest && showManual ? 'Only Razorpay is simulated. Direct transfers use real money.' : showTest ? 'Razorpay · Test mode' : 'Payment confirmation is handled by your studio.'}</span>
        <button type="button" className="cmp-payment-done" disabled={busy} onClick={close}>Done</button>
      </footer>
    </section>
  </div>, document.body);
}
