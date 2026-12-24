import { useId } from 'react';
import { albumPageCountError, quoteAlbumFields } from '../../../utils/quoteAlbumOptions';
import { defaultQuotePresets } from '../../../utils/quotePresets';
import StudioSelect from '../common/StudioSelect';
import { BookOpen } from 'lucide-react';
import './quoteAlbumOptionsEditor.css';

export default function QuoteAlbumOptionsEditor({ value = {}, onChange, className = '', presets = defaultQuotePresets }) {
  const id = useId();
  const error = albumPageCountError(value.pageCount);
  const change = (key, nextValue) => {
    const next = { ...value };
    if (nextValue === '') delete next[key];
    else next[key] = nextValue;
    onChange(next);
  };

  return (
    <section className={`quote-album-editor ${className}`} aria-labelledby={id}>
      <h2 id={id}><BookOpen className="document-section-icon" size={19} aria-hidden="true" />Album options</h2>
      <div className="quote-album-fields">
        {quoteAlbumFields.map(({ key, label, presetKey }) => {
          const fieldId = `${id}-${key}`;
          const current = value[key] ?? '';
          const options = presets[presetKey];
          const noPresets = options?.length === 0 && !current;
          return (
            <div key={key} className="quote-album-field">
              <label htmlFor={fieldId}>{label}</label>
              {options ? (
                <StudioSelect id={fieldId} title={label} className="studio-input"
                  value={current} disabled={noPresets} onChange={event => change(key, event.target.value)}>
                  <option value="">{noPresets ? 'No presets configured' : 'Not specified'}</option>
                  {options.map(option => <option key={option} value={option}>{option}</option>)}
                  {current && !options.includes(current) && <option value={current}>{current}</option>}
                </StudioSelect>
              ) : (
                <>
                  <input id={fieldId} type="text" inputMode="numeric" className="studio-input"
                    value={current} aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `${fieldId}-error` : undefined}
                    onChange={event => {
                      const input = event.target.value;
                      const count = Number(input);
                      change(key, /^\d+$/.test(input) && Number.isSafeInteger(count) ? count : input);
                    }} />
                  {error && <small id={`${fieldId}-error`} className="quote-album-error">{error}</small>}
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
