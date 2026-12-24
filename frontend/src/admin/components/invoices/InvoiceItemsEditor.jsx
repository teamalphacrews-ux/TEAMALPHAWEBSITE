import { useLayoutEffect, useRef } from 'react';
import { List, Plus } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import DocumentLineItem, { documentItemLimit } from '../common/DocumentLineItem';

export default function InvoiceItemsEditor({ items, onAdd, onItemChange, onItemsChange, onMove, formatMoney }) {
  const lastRow = useRef(null);
  const revealAdded = useRef(false);
  useLayoutEffect(() => {
    if (!revealAdded.current) return;
    revealAdded.current = false;
    lastRow.current?.querySelector('.document-item-title')?.focus({ preventScroll: true });
    lastRow.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [items.length]);

  return (
    <section className="invoice-editor-section document-editor-panel invoice-items-panel" aria-labelledby="invoice-line-items-title">
      <header className="invoice-content-heading invoice-items-heading">
        <h2 id="invoice-line-items-title"><List className="document-section-icon" size={19} aria-hidden="true" />Items <span className="qw-item-count">{items.length}</span></h2>
        <StudioButton type="button" variant="ghost" icon={Plus} disabled={items.length >= documentItemLimit}
          onClick={() => { revealAdded.current = true; onAdd(); }}>
          Add item
        </StudioButton>
      </header>
      <div className="document-lines invoice-line-items">
        {items.map((item, index) => (
          <DocumentLineItem key={index} kind="invoice" index={index} count={items.length}
            rowRef={index === items.length - 1 ? lastRow : null}
            item={item} descriptionLimit={8000} formatMoney={formatMoney}
            onField={(key, value) => onItemChange(index, key, value)}
            onMove={onMove}
            onDuplicate={position => onItemsChange([
              ...items.slice(0, position + 1), { ...item }, ...items.slice(position + 1),
            ])}
            onDelete={position => onItemsChange(items.filter((_, i) => i !== position))}
          />
        ))}
      </div>
    </section>
  );
}
