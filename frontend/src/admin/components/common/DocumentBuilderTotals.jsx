import { Pencil, Plus } from 'lucide-react';

// Amounts are calculated by each editor. Keep empty adjustments out of the ledger.
export default function DocumentBuilderTotals({
  documentName, subtotal, discount, tax, taxRateBps, total, formatMoney, onDiscount, onTax,
}) {
  const amount = paise => formatMoney(paise / 100);
  const hasDiscount = Boolean(discount);
  const hasTax = Boolean(Number(taxRateBps) || tax);

  return (
    <>
      <dl className="document-builder-totals">
        <dt>Subtotal</dt>
        <dd>{amount(subtotal)}</dd>
        {hasDiscount && <>
          <dt><button type="button" onClick={onDiscount}>
            <Pencil size={14} aria-hidden="true" /> Discount
          </button></dt>
          <dd>−{amount(discount)}</dd>
        </>}
        {hasTax && <>
          <dt><button type="button" onClick={onTax}>
            <Pencil size={14} aria-hidden="true" /> Tax ({taxRateBps / 100}%)
          </button></dt>
          <dd>{amount(tax)}</dd>
        </>}
      </dl>
      {(!hasDiscount || !hasTax) && (
        <div className="document-adjustments">
          {!hasDiscount && <button type="button" onClick={onDiscount}>
            <Plus size={15} aria-hidden="true" /> Add discount
          </button>}
          {!hasTax && <button type="button" onClick={onTax}>
            <Plus size={15} aria-hidden="true" /> Add tax
          </button>}
        </div>
      )}
      <div className="document-builder-total">
        <span>Total{tax > 0 && <small>Includes tax</small>}</span>
        <output aria-label={documentName + ' total'}>{amount(total)}</output>
      </div>
    </>
  );
}
