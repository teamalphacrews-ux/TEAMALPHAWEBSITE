import { useCallback, useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { loadRazorpayCheckout } from '../saas/api';
import { createInvoiceCheckout } from '../utils/clientInvoiceCheckout';

const post = async (url, body) => (await axios.post(url, body, { timeout: 30000 })).data;

// Keep one in-memory attempt per link, including when the client closes the
// dialog or opens a different schedule row. Never persist the link or receipt.
export default function useClientPayment(invoice, endpoint, refresh, preview = false) {
  const [request, setRequest] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const gateway = useRef(null);
  const invoiceId = invoice?._id || invoice?.documentNumber;
  const allowCheckout = !preview && Boolean(endpoint) && typeof refresh === 'function';
  const sameInvoice = attempt && attempt.endpoint === endpoint && attempt.invoiceId === invoiceId;
  const checkout = sameInvoice ? attempt : {};
  const direct = ['handoff', 'transfer'].includes(checkout.status);
  const credited = sameInvoice && (invoice?.status === 'Paid' ||
    Math.round(Number(invoice?.advancePaid) * 100) >= checkout.priorPaid + checkout.amountPaise);
  const review = ['starting', 'open', 'verifying', 'pending'].includes(checkout.status) ||
    (!credited && (direct || ['verified', 'unverified'].includes(checkout.status)));

  useEffect(() => () => {
    gateway.current?.dispose();
    gateway.current = null;
  }, [endpoint, allowCheckout]);

  const onClose = useCallback(() => { if (!gateway.current?.busy) setRequest(null); }, []);
  const isGatewayOpen = useCallback(() => Boolean(gateway.current?.open), []);
  const open = (selection = {}) => {
    if (!review) {
      gateway.current?.dispose();
      gateway.current = null;
      setAttempt(null);
    }
    setRequest({ selection, endpoint, invoiceId });
  };
  const snapshot = { endpoint, invoiceId, priorPaid: Math.round(Number(invoice?.advancePaid) * 100) };
  const startTest = (amountPaise, payee) => {
    if (!allowCheckout || direct) return;
    if (!gateway.current) {
      if (review) return;
      gateway.current = createInvoiceCheckout({
        endpoint, payee, post, loadCheckout: loadRazorpayCheckout,
        onState: state => setAttempt({ ...snapshot, ...state }), onVerified: refresh,
      });
    }
    gateway.current.run(amountPaise);
  };
  const trackTransfer = (amountPaise, status) => {
    if (preview || review || gateway.current?.busy) return;
    setAttempt({ ...snapshot, amountPaise, status });
  };
  return {
    open, review,
    dialog: request && request.endpoint === endpoint && request.invoiceId === invoiceId && {
      ...request.selection, invoice, preview, allowCheckout, isGatewayOpen, checkout, direct, credited, startTest,
      trackTransfer, clearTransfer: () => setAttempt(null), refresh, onClose,
    },
  };
}
