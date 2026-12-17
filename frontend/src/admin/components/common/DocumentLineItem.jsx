import { Copy, Ellipsis, MoveDown, MoveUp, Trash2 } from 'lucide-react';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import { WorkspaceActionMenu } from '../operations/WorkspaceActionMenu';
import DocumentTextarea from './DocumentTextarea';
import './documentLineItem.css';

export const documentItemLimit = 40;

// Keep the editing and menu geometry identical. Each builder owns its draft and undo rules.
export default function DocumentLineItem({
  kind, index, count, item, descriptionLimit, formatMoney, rowRef,
  onField, onMove, onDuplicate, onDelete, children,
}) {
  const number = index + 1;
  const quote = kind === 'quote';
  const first = IS_COMMERCIAL_DEPLOYMENT && index === 0;
  return (
    <article ref={rowRef} className={`document-item ${kind}-line-item`} aria-label={`Item ${number}`}>
      <div className="document-item-service">
        <span className="document-item-label" aria-hidden="true">Item &amp; description</span>
        <div className="document-item-copy">
          <DocumentTextarea
            singleLine rows={1} className="studio-input document-item-title"
            id={first && !quote ? 'sx-invoice-items' : undefined}
            aria-label={quote ? `Item title ${number}` : `Item ${number} title`}
            placeholder="Item name" maxLength={300} value={item.title ?? ''}
            onChange={value => onField('title', value)}
          />
          <DocumentTextarea
            className="studio-input document-item-description"
            aria-label={quote ? `Item description ${number}` : `Item ${number} description`}
            placeholder="Describe what’s included"
            rows={Math.max(2, Math.min(quote ? 7 : 8, (item.description || '').split('\n').length))}
            maxLength={descriptionLimit} value={item.description ?? ''}
            onChange={value => onField('description', value)}
          />
        </div>
      </div>
      <label className="document-item-quantity">
        <span className="document-item-label">Quantity</span>
        <input className="studio-input" type="number" inputMode="numeric" min="1" max="1000" step="1"
          aria-label={quote ? `Quantity ${number}` : `Item ${number} quantity`}
          value={item.quantity} onChange={event => onField('quantity', Number(event.target.value))} />
      </label>
      <label className="document-item-price">
        <span className="document-item-label">Unit price (₹)</span>
        <input className="studio-input" type="number" inputMode="decimal" min="0" step="0.01"
          id={first && quote ? 'sx-quote-price' : undefined}
          aria-label={quote ? `Price ${number}` : `Item ${number} price`}
          value={item.unitPricePaise / 100}
          onChange={event => onField('unitPricePaise', Math.round(Number(event.target.value) * 100))} />
      </label>
      <div className="document-item-amount">
        <span className="document-item-label">Amount</span>
        <strong>{formatMoney(item.quantity * item.unitPricePaise / 100)}</strong>
      </div>
      <WorkspaceActionMenu label={<Ellipsis size={19} aria-hidden="true" />} hideChevron
        ariaLabel={`Item ${number} actions`} className="document-item-menu" triggerVariant="ghost">
        <button type="button" disabled={index === 0} onClick={() => onMove(index, -1)}>
          <MoveUp size={16} aria-hidden="true" /> Move up
        </button>
        <button type="button" disabled={number === count} onClick={() => onMove(index, 1)}>
          <MoveDown size={16} aria-hidden="true" /> Move down
        </button>
        <button type="button" disabled={count >= documentItemLimit} onClick={() => onDuplicate(index)}>
          <Copy size={16} aria-hidden="true" /> Duplicate item
        </button>
        <button type="button" className="is-destructive danger" disabled={count === 1} onClick={() => onDelete(index)}>
          <Trash2 size={16} aria-hidden="true" /> Delete item
        </button>
      </WorkspaceActionMenu>
      {children}
    </article>
  );
}
