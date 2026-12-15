import { useLayoutEffect, useRef } from 'react';
import { Copy, MoveDown, MoveUp, Plus, Trash2, Undo2, X } from 'lucide-react';
import { documentMoney as rupees } from '../../utils/documentMoney';
import { WorkspaceActionMenu } from '../operations/WorkspaceActionMenu';
import StudioButton from '../common/StudioButton';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import QuoteItemRequirements from './QuoteItemRequirements';
import DocumentTextarea from '../common/DocumentTextarea';

const itemLimit = 40;

export default function QuoteItemsEditor({ items, presets, descriptionLimit, deletedItem, onAdd, onChange, onReorder, onDuplicate, onDelete, onUndo, onDismissUndo }) {
  const root = useRef(null);
  const revealIndex = useRef(null);
  useLayoutEffect(() => {
    if (revealIndex.current === null) return;
    const row = root.current?.querySelectorAll('.quote-line-item')[revealIndex.current];
    revealIndex.current = null;
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [items.length]);

  return (
    <section ref={root} className="document-editor-panel quote-items-editor" aria-labelledby="quote-items-heading">
      <header className="quote-builder-items-heading">
        <h2 id="quote-items-heading">Items <span className="qw-item-count">{items.length}</span></h2>
        <StudioButton type="button" variant="ghost" icon={Plus} id={IS_COMMERCIAL_DEPLOYMENT ? 'sx-quote-add-item' : undefined}
          disabled={items.length >= itemLimit} onClick={() => { revealIndex.current = items.length; onAdd(); }}>
          Add item
        </StudioButton>
      </header>
      {deletedItem && <div className="quote-line-undo">
        <span role="status">Removed “{deletedItem.item.title || 'Quotation item'}”.</span>
        <StudioButton type="button" variant="ghost" icon={Undo2} onClick={onUndo}>Undo</StudioButton>
        <StudioButton type="button" variant="icon" icon={X} label="Dismiss item undo" onClick={onDismissUndo} />
      </div>}
      <div className="quote-line-items">
        {items.map((item, index) => <article className="quote-line-item" key={index} aria-label={'Item ' + (index + 1)}>
          <div className="quote-line-copy">
            <DocumentTextarea singleLine rows={1} className="quote-line-title studio-input" aria-label={`Item title ${index + 1}`} placeholder="Item name"
              value={item.title} maxLength={300} onChange={title => onChange(index, { title })} />
            <DocumentTextarea className="quote-line-description studio-input" aria-label={`Item description ${index + 1}`} placeholder="Describe what’s included"
              value={item.description} rows={Math.max(2, Math.min(7, item.description?.split('\n').length || 1))}
              maxLength={descriptionLimit} onChange={description => onChange(index, { description })} />
          </div>
          <div className="quote-line-price">
            <label><span>Quantity</span><input className="studio-input" aria-label={`Quantity ${index + 1}`}
              type="number" inputMode="numeric" min="1" max="1000" step="1" value={item.quantity}
              onChange={event => onChange(index, { quantity: Number(event.target.value) })} /></label>
            <label><span>Unit price (₹)</span><input className="studio-input" id={IS_COMMERCIAL_DEPLOYMENT && index === 0 ? 'sx-quote-price' : undefined}
              aria-label={`Price ${index + 1}`} type="number" inputMode="decimal" min="0" step="0.01" value={item.unitPricePaise / 100}
              onChange={event => onChange(index, { unitPricePaise: Math.round(Number(event.target.value) * 100) })} /></label>
            <div className="quote-line-amount">
              <span>Amount</span><strong>{rupees(item.quantity * item.unitPricePaise / 100)}</strong>
            </div>
          </div>
          <div className="quote-line-actions">
            <QuoteItemRequirements itemNumber={index + 1} presets={presets}
              description={item.description || ''} maxLength={descriptionLimit}
              onChange={description => onChange(index, { description })} />
            <WorkspaceActionMenu label="Actions" ariaLabel={`Item ${index + 1} actions`} className="quote-line-menu" triggerVariant="ghost">
              <button type="button" disabled={index === 0} onClick={() => onReorder(index, -1)}><MoveUp size={16} aria-hidden="true" /> Move up</button>
              <button type="button" disabled={index === items.length - 1} onClick={() => onReorder(index, 1)}><MoveDown size={16} aria-hidden="true" /> Move down</button>
              <button type="button" disabled={items.length >= itemLimit} onClick={() => onDuplicate(index)}><Copy size={16} aria-hidden="true" /> Duplicate item</button>
              <button type="button" className="is-destructive" disabled={items.length === 1} onClick={() => onDelete(index)}><Trash2 size={16} aria-hidden="true" /> Delete item</button>
            </WorkspaceActionMenu>
          </div>
        </article>)}
      </div>
    </section>
  );
}
