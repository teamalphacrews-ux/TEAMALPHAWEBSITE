import { useId } from 'react';
import { defaultQuotePresets } from '../../../utils/quotePresets';
import { Images } from 'lucide-react';
import './quoteDeliverablesEditor.css';

const softCopyLimit = 30;

export default function QuoteDeliverablesEditor({ value = [], onChange, className = '', presets = defaultQuotePresets.softCopies }) {
  const headingId = useId();
  const selected = new Map(value.map(label => [label.toLowerCase(), label]));
  const presetKeys = new Set(presets.map(option => option.toLowerCase()));
  const options = [...presets, ...value.filter(label => !presetKeys.has(label.toLowerCase()))];
  const atLimit = value.length >= softCopyLimit;

  return (
    <section className={`quote-deliverables-editor ${className}`} aria-labelledby={headingId}>
      <h2 id={headingId}><Images className="document-section-icon" size={19} aria-hidden="true" />Client deliverables</h2>
      <fieldset>
        <legend>Soft copies{selected.size > 0 && <span className="quote-deliverables-count"> · {selected.size} selected</span>}</legend>
        {!options.length && <p className="studio-muted">Your studio has no soft copy presets configured.</p>}
        {atLimit && <p className="studio-muted">Up to {softCopyLimit} soft copies can be selected per quote.</p>}
        <div className="quote-deliverables-options">
          {options.map(option => {
            const saved = selected.get(option.toLowerCase());
            return (
              <label key={option}>
                <input
                  type="checkbox"
                  checked={Boolean(saved)}
                  disabled={atLimit && !saved}
                  onChange={event => onChange(event.target.checked
                    ? [...value, option]
                    : value.filter(label => label !== saved))}
                />
                <span>{option}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
    </section>
  );
}
