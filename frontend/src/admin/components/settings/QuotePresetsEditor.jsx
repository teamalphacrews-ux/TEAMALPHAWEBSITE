import { useId, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  defaultQuotePresets,
  quotePresetGroups,
  quotePresetLabelLimit,
  quotePresetLimit,
  quotePresetListError,
} from '../../../utils/quotePresets';
import StudioButton from '../common/StudioButton';
import StudioSelect from '../common/StudioSelect';
import { SettingsGroup } from './SettingsDisclosures';
import './quotePresetsEditor.css';

const labels = Object.fromEntries(quotePresetGroups.flatMap(group => group.lists.map(({ key, label }) => [key, label])));

export default function QuotePresetsEditor({ value, onChange }) {
  const [selected, setSelected] = useState('video');
  const id = useId();
  const listRef = useRef(null);
  const addRef = useRef(null);
  const presets = value[selected];
  const defaults = defaultQuotePresets[selected];
  const isDefault = presets.length === defaults.length && presets.every((preset, index) => preset === defaults[index]);
  const error = quotePresetListError(presets);
  const label = labels[selected];

  const focusRow = (index, control) => requestAnimationFrame(() => {
    const target = listRef.current?.children[index]?.querySelector(control);
    (target || addRef.current)?.focus();
  });

  return (
    <SettingsGroup title="Preset lists" defaultOpen>
      <div className="quote-presets-editor">
        <div className="quote-presets-toolbar">
          <label className="studio-field quote-presets-list-select">
            <span>Preset list</span>
            <StudioSelect title="Preset list" className="studio-input" value={selected} onChange={event => setSelected(event.target.value)}>
              {quotePresetGroups.map(group => (
                <optgroup key={group.label} label={group.label}>
                  {group.lists.map(({ key, label: listLabel }) => <option key={key} value={key}>{listLabel}</option>)}
                </optgroup>
              ))}
            </StudioSelect>
          </label>
          <StudioButton ref={addRef} type="button" variant="outline" icon={Plus}
            disabled={presets.length >= quotePresetLimit}
            onClick={() => {
              onChange(selected, [...presets, '']);
              focusRow(presets.length, 'input');
            }}>
            Add preset
          </StudioButton>
        </div>
        {error && <p id={id + '-error'} className="quote-presets-error" role="status">{error}</p>}
        {presets.length ? (
          <ul className="quote-presets-list" ref={listRef} aria-label={label + ' presets'} aria-describedby={error ? id + '-error' : undefined}>
            {presets.map((preset, index) => (
              <li key={selected + '-' + index}>
                <input type="text" className="studio-input" aria-label={`${label} preset ${index + 1}`} placeholder="Preset name"
                  maxLength={quotePresetLabelLimit} value={preset}
                  onChange={event => onChange(selected, presets.map((entry, i) => i === index ? event.target.value : entry))} />
                <StudioButton type="button" variant="icon" icon={Trash2} label={'Remove ' + (preset.trim() || `${label} preset ${index + 1}`)}
                  onClick={() => {
                    onChange(selected, presets.filter((_, i) => i !== index));
                    focusRow(Math.min(index, presets.length - 2), 'button');
                  }} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="quote-presets-empty">This list is empty. Add a preset to offer it in the quote builder.</p>
        )}
        <div className="quote-presets-list-actions">
          <StudioButton type="button" variant="ghost" disabled={isDefault} onClick={() => {
            onChange(selected, [...defaults]);
            focusRow(0, 'button');
          }}>Restore defaults</StudioButton>
          <StudioButton type="button" variant="ghost" disabled={!presets.length} onClick={() => {
            onChange(selected, []);
            focusRow(0, 'button');
          }}>Clear list</StudioButton>
        </div>
      </div>
    </SettingsGroup>
  );
}
