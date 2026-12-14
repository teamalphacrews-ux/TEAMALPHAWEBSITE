import { useLayoutEffect, useRef } from 'react';
import { Copy, MoveDown, MoveUp, Plus, Trash2 } from 'lucide-react';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import StudioButton from '../common/StudioButton';
import DocumentTextarea from '../common/DocumentTextarea';
import { WorkspaceActionMenu } from '../operations/WorkspaceActionMenu';

const itemLimit = 40;

export default function InvoiceItemsEditor({ items, onAdd, onItemChange, onItemsChange, onMove, formatMoney }) {
  const lastRow = useRef(null);
  const revealAdded = useRef(false);
  useLayoutEffect(() => {
    if (!revealAdded.current) return;
    revealAdded.current = false;
    lastRow.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [items.length]);

  return (
    <section className="invoice-editor-section document-editor-panel invoice-items-panel" aria-labelledby="invoice-line-items-title">
      <header className="invoice-content-heading invoice-items-heading">
        <h2 id="invoice-line-items-title">Items <span className="qw-item-count">{items.length}</span></h2>
        <StudioButton type="button" variant="ghost" icon={Plus} disabled={items.length >= itemLimit}
          onClick={() => { revealAdded.current = true; onAdd(); }}>
          Add item
        </StudioButton>
      </header>
      <div className="invoice-line-items">
      {items.map((item, index) => <article className="invoice-line-item" key={index} aria-label={'Item ' + (index + 1)}
        ref={index === items.length - 1 ? lastRow : null}>
        <div className="invoice-line-copy">
          <DocumentTextarea singleLine rows={1} className="studio-input invoice-line-title" id={IS_COMMERCIAL_DEPLOYMENT && index === 0 ? 'sx-invoice-items' : undefined}
            aria-label={`Item ${index + 1} title`} placeholder="Item name" maxLength={300} value={item.title ?? ''}
            onChange={title => onItemChange(index, 'title', title)} />
          <DocumentTextarea className="studio-input invoice-line-description" aria-label={`Item ${index + 1} description`}
            placeholder="Describe what’s included" rows={Math.max(2, Math.min(8, (item.description || '').split('\n').length))}
            maxLength={8000} value={item.description ?? ''} onChange={description => onItemChange(index, 'description', description)} />
        </div>
        <div className="invoice-line-pricing">
          <label><span>Quantity</span><input className="studio-input" aria-label={`Item ${index + 1} quantity`}
            type="number" inputMode="numeric" min="1" max="1000" step="1" value={item.quantity}
            onChange={event => onItemChange(index, 'quantity', Number(event.target.value))} /></label>
          <label><span>Unit price (₹)</span><input className="studio-input" aria-label={`Item ${index + 1} price`}
            type="number" inputMode="decimal" min="0" step="0.01" value={item.unitPricePaise / 100}
            onChange={event => onItemChange(index, 'unitPricePaise', Math.round(Number(event.target.value) * 100))} /></label>
          <div className="invoice-line-amount">
            <span>Amount</span>
            <strong>{formatMoney(item.quantity * item.unitPricePaise / 100)}</strong>
          </div>
        </div>
        <div className="invoice-line-actions">
          <WorkspaceActionMenu label="Actions" ariaLabel={`Item ${index + 1} actions`} className="invoice-line-menu" triggerVariant="ghost">
            <button type="button" disabled={index === 0} onClick={() => onMove(index, -1)}><MoveUp size={16} aria-hidden="true" />Move up</button>
            <button type="button" disabled={index === items.length - 1} onClick={() => onMove(index, 1)}><MoveDown size={16} aria-hidden="true" />Move down</button>
            <button type="button" disabled={items.length >= itemLimit}
              onClick={() => onItemsChange([...items.slice(0, index + 1), { ...item }, ...items.slice(index + 1)])}><Copy size={16} aria-hidden="true" />Duplicate item</button>
            <button type="button" className="danger" disabled={items.length === 1}
              onClick={() => onItemsChange(items.filter((_, position) => position !== index))}><Trash2 size={16} aria-hidden="true" />Delete item</button>
          </WorkspaceActionMenu>
        </div>
      </article>)}
      </div>
    </section>
  );
}
