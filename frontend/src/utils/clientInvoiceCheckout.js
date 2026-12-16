// Keep the signed checkout response in memory so a delayed confirmation can be
// checked again without opening another order or persisting public-link data.
const recheckDelays = [2000, 5000, 10000];

export function createInvoiceCheckout({ endpoint, payee, loadCheckout, post, onState, onVerified }) {
  let active = true, busy = false, finished = false, checkout, receipt, amount;
  let timer, rechecks = 0;
  const update = status => {
    if (active) onState({ status, amountPaise: amount });
  };
  const pending = () => {
    if (!active) return;
    update('pending');
    if (rechecks < recheckDelays.length) {
      timer = setTimeout(() => {
        if (receipt) run(amount);
      }, recheckDelays[rechecks++]);
    }
  };

  async function run(amountPaise) {
    if (!active || busy || finished) return;
    clearTimeout(timer);
    busy = true;
    try {
      if (!receipt) {
        if (!Number.isSafeInteger(amountPaise) || amountPaise < 100) throw new Error('Invalid amount');
        amount = amountPaise;
        update('starting');
        const Razorpay = await loadCheckout();
        if (!active) return;
        const order = await post(endpoint + '/payments/order', { amountPaise });
        if (!active) return;
        if (order?.testMode !== true || order.currency !== 'INR' || order.amountPaise !== amount ||
            typeof order.keyId !== 'string' || !/^rzp_test_[a-zA-Z0-9]+$/.test(order.keyId) ||
            typeof order.orderId !== 'string' || !/^order_[a-zA-Z0-9]{1,64}$/.test(order.orderId)) {
          throw new Error('Unexpected checkout order');
        }
        const response = await new Promise((resolve, reject) => {
          checkout = new Razorpay({
            key: order.keyId, order_id: order.orderId, amount, currency: order.currency,
            name: payee || 'Studio invoice', description: 'Invoice payment · Test mode',
            config: { display: {
              blocks: { upi: { name: 'Pay by UPI', instruments: [{ method: 'upi' }] } },
              sequence: ['block.upi'], preferences: { show_default_blocks: false },
            } },
            theme: { color: '#293b50' }, retry: { enabled: false },
            modal: { ondismiss: () => resolve(null) },
            handler: resolve,
          });
          checkout.on('payment.failed', () => reject(new Error('Checkout failed')));
          update('open');
          checkout.open();
        });
        checkout = null;
        if (!active) return;
        if (response === null) { update('cancelled'); return; }
        const { razorpay_payment_id, razorpay_order_id, razorpay_signature } = response;
        if (razorpay_order_id !== order.orderId ||
            typeof razorpay_payment_id !== 'string' || !/^pay_[a-zA-Z0-9]{1,64}$/.test(razorpay_payment_id) ||
            typeof razorpay_signature !== 'string' || !/^[a-fA-F0-9]{64}$/.test(razorpay_signature)) {
          throw new Error('Unrecognised checkout response');
        }
        receipt = { razorpay_payment_id, razorpay_order_id, razorpay_signature };
      }

      update('verifying');
      const result = await post(endpoint + '/payments/verify', receipt);
      if (!active) return;
      if (result?.status === 'pending') { pending(); return; }
      finished = true;
      receipt = null;
      if (result?.status !== 'verified') { update('unverified'); return; }
      update('verified');
    } catch (error) {
      if (receipt && [400, 404, 409].includes(error.response?.status)) {
        finished = true;
        receipt = null;
        update('unverified');
      } else if (receipt) pending();
      else update('failed');
      return;
    } finally {
      checkout = null;
      busy = false;
    }
    onVerified();
  }

  return {
    run,
    get busy() { return busy; },
    get open() { return Boolean(checkout); },
    dispose() { active = false; clearTimeout(timer); receipt = null; checkout?.close?.(); },
  };
}
