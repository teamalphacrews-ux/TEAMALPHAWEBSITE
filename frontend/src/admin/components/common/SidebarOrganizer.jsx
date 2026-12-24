import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { editableSidebarOrder, moveSidebarItem, sidebarItemKey, sortSidebarItems } from '../../../utils/sidebarOrder';
import { studioText } from '../../../utils/studioTranslations';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from './StudioButton';
import StudioIcon from './StudioIcon';
import { useStudioPreferences } from './StudioPreferences';
import './sidebarOrganizer.css';

function SidebarOrderDialog({ sections, sidebarSections, mobile, onClose }) {
  const { preferences, update } = useStudioPreferences();
  const [mode, setMode] = useState(preferences.sidebarSort);
  const [order, setOrder] = useState(preferences.sidebarOrder);
  const [sectionId, setSectionId] = useState(sections[0]?.id);
  const [announcement, announce] = useState('');
  const movedButton = useRef(null);
  const section = sections.find(group => group.id === sectionId) || sections[0];
  const items = sortSidebarItems(section?.items || [], mode, order, preferences.language);
  const itemName = item => item.label ?? studioText(preferences.language, item.name);

  useLayoutEffect(() => {
    const button = movedButton.current;
    if (!button) return;
    movedButton.current = null;
    button.focus({ preventScroll: true });
    button.closest('li')?.scrollIntoView({ block: 'nearest' });
  }, [order]);

  function move(item, index, direction, button) {
    const position = index + direction;
    if (position < 0 || position >= items.length) return;
    movedButton.current = button;
    const allSections = mobile ? [...sidebarSections, sections[0]] : sections;
    const current = editableSidebarOrder(allSections, mode, order, preferences.language);
    setOrder(moveSidebarItem(current, items, sidebarItemKey(item), direction));
    setMode('custom');
    announce(`${itemName(item)}, position ${position + 1} of ${items.length}.`);
  }

  function save() {
    update({ sidebarSort: mode, sidebarOrder: order });
    onClose();
  }

  return <OperationsModal className="sx-order-overlay" title={mobile ? 'Organize menu' : 'Organize sidebar'}
    description={mobile ? 'Move tiles or choose a group to sort its pages.' : 'Use the arrows to move pages within each section.'} onClose={onClose}
    footer={<><StudioButton type="button" onClick={onClose}>Cancel</StudioButton><StudioButton type="button" variant="primary" onClick={save}>Save order</StudioButton></>}>
    <div className="sx-sidebar-order-editor">
      <div className="sx-order-controls">
        <label className="studio-field"><span>Section</span>
          <select className="studio-input" value={section.id} onChange={event => { setSectionId(event.target.value); announce(''); }}>
            {sections.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
          </select>
        </label>
        <label className="studio-field"><span>Sort all sections</span>
          <select className="studio-input" value={mode} onChange={event => { setMode(event.target.value); announce(''); }}>
            <option value="default">Studio default</option>
            <option value="alphabetical">Alphabetical (A–Z)</option>
            <option value="custom">Custom order</option>
          </select>
        </label>
      </div>
      <ol className="sx-sidebar-order-list" aria-label={section.label}>
        {items.map((item, index) => <li key={sidebarItemKey(item)}>
          <StudioIcon icon={item.icon} size={18} decorative />
          <span dir="auto">{itemName(item)}</span>
          {items.length > 1 && <>
            <StudioButton type="button" variant="icon" icon={ArrowUp} label={`Move ${itemName(item)} up`} aria-disabled={index === 0} onClick={event => move(item, index, -1, event.currentTarget)} />
            <StudioButton type="button" variant="icon" icon={ArrowDown} label={`Move ${itemName(item)} down`} aria-disabled={index === items.length - 1} onClick={event => move(item, index, 1, event.currentTarget)} />
          </>}
        </li>)}
      </ol>
      {items.length === 1 && <p className="studio-muted">This section has only one item to show.</p>}
      <span className="sx-order-announcement" role="status">{announcement}</span>
    </div>
  </OperationsModal>;
}

export default function SidebarOrganizer({ sections, sidebarSections = sections, mobile = false, label }) {
  const [open, setOpen] = useState(false);
  if (!sections.length) return null;
  return <>
    <button type="button" className={mobile ? 'studio-more-settings sx-more-organize' : 'studio-nav-item sx-desk-organize'} aria-label={mobile ? undefined : 'Organize sidebar'}
      aria-haspopup="dialog" title={mobile ? undefined : 'Organize sidebar'} onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setOpen(true);
      }}>
      <ArrowUpDown size={18} aria-hidden="true" /><span className={mobile ? undefined : 'studio-nav-text'}>{label ?? 'Organize'}</span>
    </button>
    {open && <SidebarOrderDialog sections={sections} sidebarSections={sidebarSections} mobile={mobile} onClose={() => setOpen(false)} />}
  </>;
}
