import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ArrowDownAZ, ChevronDown, GripVertical, LayoutGrid, ListOrdered, RotateCcw } from 'lucide-react';
import { editableSidebarOrder, moveSidebarItemTo, sidebarItemKey, sortSidebarItems } from '../../../utils/sidebarOrder';
import { studioText } from '../../../utils/studioTranslations';
import { OperationsModal } from '../operations/OperationsUI';
import StudioButton from './StudioButton';
import StudioAppIcon from './StudioAppIcon';
import StudioIcon from './StudioIcon';
import { useStudioPreferences } from './StudioPreferences';
import { workspaceIconTones } from './workspaceNavigation';
import { useOrderDrag } from './useOrderDrag';
import './sidebarOrganizer.css';

const groupTones = { billing: 'green', operations: 'amber', communication: 'violet', studio: 'indigo' };
const sorts = [
  { id: 'default', title: 'Studio default', label: 'Default', icon: <RotateCcw size={16} aria-hidden="true" /> },
  { id: 'alphabetical', title: 'Alphabetical (A–Z)', label: 'A–Z', icon: <ArrowDownAZ size={16} aria-hidden="true" /> },
  { id: 'custom', title: 'Custom order', label: 'Custom', icon: <ListOrdered size={16} aria-hidden="true" /> },
];

function SidebarOrderDialog({ sections, sidebarSections, mobile, onClose }) {
  const { preferences, update } = useStudioPreferences();
  const [mode, setMode] = useState(preferences.sidebarSort);
  const [order, setOrder] = useState(preferences.sidebarOrder);
  const [sectionId, setSectionId] = useState(sections[0]?.id);
  const [expanded, setExpanded] = useState(null);
  const [announcement, announce] = useState('');
  const movedButton = useRef(null);
  const drag = useOrderDrag();
  const section = sections.find(group => group.id === sectionId) || sections[0];
  const items = sortSidebarItems(section?.items || [], mode, order, preferences.language);
  const itemName = item => item.label ?? studioText(preferences.language, item.name);
  const SectionIcon = section.icon || LayoutGrid;

  useLayoutEffect(() => {
    const button = movedButton.current;
    if (!button) return;
    movedButton.current = null;
    button.focus({ preventScroll: true });
    button.closest('li')?.scrollIntoView({ block: 'nearest' });
  }, [order]);

  function move(item, position, button) {
    if (position < 0 || position >= items.length) return;
    movedButton.current = button;
    const allSections = mobile ? [...sidebarSections, sections[0]] : sections;
    const current = editableSidebarOrder(allSections, mode, order, preferences.language);
    setOrder(moveSidebarItemTo(current, items, sidebarItemKey(item), position));
    setMode('custom');
    announce(`${itemName(item)}, position ${position + 1} of ${items.length}.`);
  }

  function choose(section, sort) {
    drag.cancel();
    setSectionId(section);
    setMode(sort);
    setExpanded(null);
    announce('');
  }

  function save() {
    update({ sidebarSort: mode, sidebarOrder: order });
    onClose();
  }

  return <OperationsModal className="sx-order-overlay" title={mobile ? 'Organize menu' : 'Organize sidebar'}
    description={items.length > 1 ? 'Drag a handle or tap for arrows.' : 'Choose a section to arrange its pages.'}
    onClose={onClose}
    footer={<><StudioButton type="button" onClick={onClose}>Cancel</StudioButton><StudioButton type="button" variant="primary" onClick={save}>Save order</StudioButton></>}>
    <div className="sx-sidebar-order-editor">
      <label className="sx-order-section">
        <span>Section</span>
        <span className="sx-order-value" aria-hidden="true">
          {mobile ? <StudioIcon icon={SectionIcon} size={17} decorative /> : <SectionIcon size={17} />}
          <b>{section.label}</b><ChevronDown size={16} />
        </span>
        <select aria-label="Section" value={section.id} onChange={event => choose(event.target.value, mode)}>
          {sections.map(group => <option key={group.id} value={group.id}>{group.label}</option>)}
        </select>
      </label>
      <fieldset className="sx-order-sort">
        <legend>Sort all sections</legend>
        <div>{sorts.map(({ id, title, label, icon }) =>
          <label key={id}>
            <input type="radio" name="sidebar-sort" value={id} checked={mode === id} aria-label={title} onChange={() => choose(section.id, id)} />
            <span>{icon}{label}</span>
          </label>)}</div>
      </fieldset>
      <ol className="sx-sidebar-order-list" aria-label={section.label}>
        {items.map((item, index) => {
          const key = sidebarItemKey(item);
          const selected = expanded === key;
          const name = itemName(item);
          const movable = items.length > 1;
          return <li key={key} className={selected ? 'is-selected' : ''}>
            <button type="button" className="sx-order-row" aria-expanded={movable ? selected : undefined}
              aria-label={movable ? `Reorder ${name}` : name} disabled={!movable}
              onPointerDownCapture={drag.resetClick}
              onClick={event => { if (drag.allowClick(event)) setExpanded(selected ? null : key); }}
              onKeyDown={event => {
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                event.preventDefault();
                move(item, index + (event.key === 'ArrowUp' ? -1 : 1), event.currentTarget);
              }}>
              {mobile ? <StudioIcon icon={item.icon} size={20} decorative /> :
                <StudioAppIcon icon={item.icon} tone={workspaceIconTones[item.path] || groupTones[item.id]} size={32} />}
              <span dir="auto" className="sx-order-name">{name}</span>
              {movable && <span className="sx-order-grip" aria-hidden="true"
                onPointerDown={event => drag.start(event, index, (to, button) => move(item, to, button))}>
                <GripVertical size={20} />
              </span>}
            </button>
            {selected && <div className="sx-order-steps">
              <button type="button" aria-label={`Move ${name} up`} aria-disabled={index === 0} onClick={event => move(item, index - 1, event.currentTarget)}><ArrowUp size={18} /></button>
              <button type="button" aria-label={`Move ${name} down`} aria-disabled={index === items.length - 1} onClick={event => move(item, index + 1, event.currentTarget)}><ArrowDown size={18} /></button>
            </div>}
          </li>;
        })}
      </ol>
      {items.length === 1 && <p className="studio-muted">This section has only one item.</p>}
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
