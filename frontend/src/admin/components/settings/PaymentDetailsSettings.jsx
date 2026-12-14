import { SettingsGroup } from './SettingsDisclosures';
import { formatBankDetails, readBankDetails } from '../../../utils/studioPaymentSettings';

// The sticky save bar appears on the first edit and can cover a tabbed field
// even when the browser considers that field inside the viewport.
function revealField({ target }) {
  requestAnimationFrame(() => {
    if (document.activeElement !== target) return;
    const bar = target.closest('.settings-grouped')?.querySelector('.settings-save-bar');
    if (bar && target.getBoundingClientRect().bottom + 12 > bar.getBoundingClientRect().top) {
      target.scrollIntoView({ block: 'center' });
    }
  });
}

export default function PaymentDetailsSettings({ values, change }) {
  const bank = readBankDetails(values.bankDetails);
  const bankField = (key, label, props = {}) => (
    <label className="studio-field">
      <span>{label}</span>
      <input className="studio-input" type="text" autoComplete="off" spellCheck={false}
        value={bank[key]} maxLength={120} {...props}
        onChange={event => {
          const value = event.target.value;
          change('bankDetails', formatBankDetails({ ...bank, [key]: key === 'ifsc' ? value.toUpperCase() : value }));
        }} />
    </label>
  );

  return <SettingsGroup defaultOpen title="UPI & bank details" className="settings-payment-details"
    description="Clients see these details when they choose Make payment on a Client Smart Link.">
    <div className="settings-editor-fields" onFocusCapture={revealField} onChangeCapture={revealField}>
      <label className="studio-field workspace-wide">
        <span>UPI ID</span>
        <input className="studio-input" type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false}
          autoComplete="off" maxLength={100} placeholder="studio@bank" value={values.upiId || ''}
          onChange={event => change('upiId', event.target.value)} />
      </label>
      {bank ? <>
        {bankField('holder', 'Account holder', { placeholder: 'Name on the account' })}
        {bankField('bank', 'Bank name')}
        {bankField('account', 'Account number', { inputMode: 'numeric', maxLength: 34 })}
        {bankField('ifsc', 'IFSC code', { autoCapitalize: 'characters', maxLength: 11 })}
      </> : <label className="studio-field workspace-wide">
        <span>Bank transfer details</span>
        <textarea className="studio-input" autoComplete="off" rows={5} maxLength={4000}
          value={values.bankDetails} onChange={event => change('bankDetails', event.target.value)} />
        <small>Clear this text to enter the account holder, bank name, account number and IFSC separately.</small>
      </label>}
      <label className="studio-field workspace-wide">
        <span>Payment instructions (optional)</span>
        <textarea className="studio-input" rows={2} maxLength={4000} placeholder="Please include your invoice number as the reference."
          value={values.paymentInstructions || ''} onChange={event => change('paymentInstructions', event.target.value)} />
      </label>
    </div>
    <p className="settings-help">Save either method or both. Updates apply to existing Smart Links for methods enabled on the invoice. Clear a method and save to remove it.</p>
  </SettingsGroup>;
}
