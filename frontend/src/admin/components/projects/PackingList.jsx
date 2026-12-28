import { useEffect, useState } from 'react';
import { Backpack, ChevronDown, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import StudioButton from '../common/StudioButton';
import { editPackingList, itemLimit, loadPackingList, packingScope, storePackingList, titleLimit } from './packingListData.js';
import './packingList.css';

export default function PackingList({ user, eventId }) {
  const scope = packingScope(user, eventId);
  return scope ? <ShootKit key={scope} scope={scope} /> : null;
}

function ShootKit({ scope }) {
  const [{ items, temporary }, setList] = useState(() => loadPackingList(scope));
  const [editing, setEditing] = useState(null);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const packed = items.filter(row => row.packed).length;
  const resetEditor = () => { setEditing(null); setConfirm(''); setError(''); };
  useEffect(() => {
    const sync = event => {
      if (event.key !== scope && event.key !== null) return;
      setList(loadPackingList(scope));
      resetEditor();
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [scope]);
  const apply = (action, index, value) => {
    try {
      const next = editPackingList(items, action, index, value);
      setList({ items: next, temporary: !storePackingList(scope, next) });
      resetEditor();
    } catch (err) { setError(err.message); }
  };
  const editItem = (index, title = '') => {
    resetEditor();
    setEditing({ index, title });
  };
  const editor = editing && <form className="packing-editor" onSubmit={event => {
    event.preventDefault();
    apply(editing.index < 0 ? 'add' : 'rename', editing.index, editing.title);
  }}>
    <input className="studio-input" type="text" maxLength={titleLimit} autoFocus required
      aria-label="Gear name" placeholder="e.g. Portable recorder" value={editing.title}
      onChange={event => { setError(''); setEditing({ ...editing, title: event.target.value }); }} />
    {error && <span role="alert">{error}</span>}
    <StudioButton type="button" size="sm" variant="ghost" onClick={resetEditor}>Cancel</StudioButton>
    <StudioButton type="submit" size="sm" variant="primary">{editing.index < 0 ? 'Add item' : 'Save'}</StudioButton>
  </form>;
  return <details className="shoot-kit">
    <summary>
      <Backpack aria-hidden="true" size={18} />
      <strong>Packing list</strong>
      <span role="status">{packed} of {items.length} packed</span>
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
    <progress value={packed} max={Math.max(1, items.length)} aria-label="Packing progress" />
    <p className="studio-muted" role="status">{temporary
      ? 'Device storage unavailable. Changes last until you leave this screen.'
      : 'Saved on this device for this shoot. Only you see these checks. Keep client details out of gear names.'}</p>
    <ul>
      {items.map((item, index) => <li key={item.title}>
        {editing?.index === index ? editor : <>
          <label>
            <input type="checkbox" checked={item.packed} onChange={() => apply('toggle', index)} disabled={Boolean(editing || confirm)} />
            <span>{item.title}</span>
          </label>
          <StudioButton iconOnly icon={Pencil} aria-label={'Rename ' + item.title} disabled={Boolean(editing || confirm)}
            variant="ghost" onClick={() => editItem(index, item.title)} />
          <StudioButton iconOnly icon={Trash2} aria-label={'Remove ' + item.title} disabled={Boolean(editing || confirm)}
            variant="ghost" onClick={() => setConfirm('remove-' + index)} />
          {confirm === 'remove-' + index && <div className="packing-toolbar">
            <StudioButton variant="ghost" onClick={resetEditor}>Cancel</StudioButton>
            <StudioButton variant="destructive" onClick={() => apply('remove', index)}>Remove item</StudioButton>
          </div>}
        </>}
      </li>)}
    </ul>
    {editing?.index === -1 && editor}
    {!editing && !confirm && <div className="packing-toolbar">
      {items.length < itemLimit && <StudioButton icon={Plus} size="sm" onClick={() => editItem(-1)}>Add gear</StudioButton>}
      {packed > 0 && <StudioButton size="sm" variant="ghost" icon={RotateCcw} onClick={() => setConfirm('reset')}>Reset checks</StudioButton>}
      <StudioButton size="sm" variant="ghost" onClick={() => setConfirm('restore')}>Restore defaults</StudioButton>
    </div>}
    {['reset', 'restore'].includes(confirm) && <div className="packing-toolbar">
      <p>{confirm === 'reset' ? 'Clear all checks and keep your gear list?' : 'Replace your list with the original eight items and clear all checks?'}</p>
      <StudioButton variant="ghost" onClick={resetEditor}>Cancel</StudioButton>
      <StudioButton variant="primary" onClick={() => apply(confirm)}>{confirm === 'reset' ? 'Clear checks' : 'Replace list'}</StudioButton>
    </div>}
  </details>;
}
