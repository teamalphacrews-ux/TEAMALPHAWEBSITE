import { useLayoutEffect, useRef } from 'react';
import { List, Plus, Undo2, X } from 'lucide-react';
import { documentMoney as rupees } from '../../utils/documentMoney';
import StudioButton from '../common/StudioButton';
import { IS_COMMERCIAL_DEPLOYMENT } from '../../../saas/release';
import QuoteItemRequirements from './QuoteItemRequirements';
import DocumentLineItem, { documentItemLimit } from '../common/DocumentLineItem';

export default function QuoteItemsEditor({ items, presets, descriptionLimit, deletedItem, onAdd, onChange, onReorder, onDuplicate, onDelete, onUndo, onDismissUndo }) {
  const root = useRef(null);
  const revealIndex = useRef(null);
  useLayoutEffect(() => {
    if (revealIndex.current === null) return;
    const row = root.current?.querySelectorAll('.quote-line-item')[revealIndex.current];
    revealIndex.current = null;
    row?.querySelector('.document-item-title')?.focus({ preventScroll: true });
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [items.length]);

  return (
    <section ref={root} className="document-editor-panel quote-items-editor" aria-labelledby="quote-items-heading">
      <header className="quote-builder-items-heading">
        <h2 id="quote-items-heading"><List className="document-section-icon" size={19} aria-hidden="true" />Items <span className="qw-item-count">{items.length}</span></h2>
        <StudioButton type="button" variant="ghost" icon={Plus} id={IS_COMMERCIAL_DEPLOYMENT ? 'sx-quote-add-item' : undefined}
          disabled={items.length >= documentItemLimit} onClick={() => { revealIndex.current = items.length; onAdd(); }}>
          Add item
        </StudioButton>
      </header>
      {deletedItem && <div className="quote-line-undo">
        <span role="status">Removed “{deletedItem.item.title || 'Quotation item'}”.</span>
        <StudioButton type="button" variant="ghost" icon={Undo2} onClick={onUndo}>Undo</StudioButton>
        <StudioButton type="button" variant="icon" icon={X} label="Dismiss item undo" onClick={onDismissUndo} />
      </div>}
      <div className="document-lines quote-line-items">
        {items.map((item, index) => (
          <DocumentLineItem key={index} kind="quote" index={index} count={items.length}
            item={item} descriptionLimit={descriptionLimit} formatMoney={rupees}
            onField={(key, value) => onChange(index, { [key]: value })}
            onMove={onReorder} onDelete={onDelete} onDuplicate={onDuplicate}>
            <QuoteItemRequirements itemNumber={index + 1} presets={presets}
              description={item.description || ''} maxLength={descriptionLimit}
              onChange={description => onChange(index, { description })} />
          </DocumentLineItem>
        ))}
      </div>
    </section>
  );
}
