import StudioButton from '../common/StudioButton';
import { suggestQuoteTemplate } from '../../../utils/quoteSuggestion';

export default function QuoteSuggestion({ lead, templates, onUse }) {
  const suggestion = suggestQuoteTemplate(lead, templates);
  if (!suggestion) return null;
  const { template, services, subtotal } = suggestion;
  const price = (subtotal / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return <section className="quote-setup-wide quote-setup-templates" aria-label="Suggested template">
    <h2>{template.name}</h2>
    <p>Matches {[lead.eventType, ...services].join(' · ')}<br/>{price} before discounts and tax</p>
    <StudioButton type="button" variant="outline" onClick={() => onUse(template)}>Use suggested template</StudioButton>
  </section>;
}
