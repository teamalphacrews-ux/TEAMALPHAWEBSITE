import { useState } from 'react';
import { Camera, Plus, Tv, Video } from 'lucide-react';
import { defaultQuotePresets, quoteRequirementLists } from '../../../utils/quotePresets';
import StudioButton from '../common/StudioButton';
import { OperationsModal } from '../operations/OperationsUI';
import './quoteItemRequirements.css';

const groupIcons = {
  video: <Video size={16} aria-hidden="true" />,
  photos: <Camera size={16} aria-hidden="true" />,
  other: <Tv size={16} aria-hidden="true" />,
};

export default function QuoteItemRequirements({ itemNumber, description, maxLength, onChange, presets = defaultQuotePresets }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState([]);
  const groups = quoteRequirementLists.filter(({ key }) => presets[key].length);
  const selectedKeys = new Set(selected.map(option => option.toLowerCase()));
  const existing = new Set(description.split('\n').map(line => line.trim().replace(/^[-*•]\s+/, '').toLowerCase()));
  const additions = selected.filter(option => !existing.has(option.toLowerCase()));
  const separator = description && !description.endsWith('\n') ? '\n' : '';
  const nextDescription = description + separator + additions.join('\n');
  const exceedsLimit = additions.length > 0 && nextDescription.length > maxLength;

  return <>
    <div className="quote-requirements-trigger">
      <StudioButton type="button" variant="ghost" icon={Plus}
        aria-label={`Add requirements for item ${itemNumber}`} aria-haspopup="dialog"
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          setSelected([]);
          setOpen(true);
        }}>
        Requirements
      </StudioButton>
    </div>
    {open && (
      <OperationsModal title="Add requirements" description={groups.length ? 'Choose the services to add to this item’s description.' : 'Your studio has no requirement presets configured.'}
        className="quote-requirements-dialog" onClose={() => setOpen(false)}
        footer={<>
          <StudioButton type="button" variant="outline" onClick={() => setOpen(false)}>Cancel</StudioButton>
          <StudioButton type="button" variant="primary" disabled={!additions.length || exceedsLimit}
            onClick={() => {
              onChange(nextDescription);
              setOpen(false);
            }}>
            Add selected
          </StudioButton>
        </>}>
        <div className="quote-requirements-groups">
          {groups.map(({ key, label }) => (
            <fieldset key={key}>
              <legend>{groupIcons[key]}{label}</legend>
              {presets[key].map(option => {
                const labelKey = option.toLowerCase();
                const alreadyAdded = existing.has(labelKey);
                return (
                  <label key={option} className="quote-requirement-option">
                    <input type="checkbox" checked={alreadyAdded || selectedKeys.has(labelKey)} disabled={alreadyAdded}
                      onChange={event => {
                        const checked = event.target.checked;
                        setSelected(previous => {
                          const remaining = previous.filter(value => value.toLowerCase() !== labelKey);
                          return checked ? [...remaining, option] : remaining;
                        });
                      }} />
                    <span>{option}{alreadyAdded && <small>Already added</small>}</span>
                  </label>
                );
              })}
            </fieldset>
          ))}
        </div>
        {exceedsLimit && <p className="quote-requirements-limit" role="status">
          The description is too long. Select fewer requirements or shorten the existing text.
        </p>}
      </OperationsModal>
    )}
  </>;
}
