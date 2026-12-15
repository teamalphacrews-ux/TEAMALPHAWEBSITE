import { ArrowRight, ChevronDown, Info } from 'lucide-react';
import { Link } from 'react-router-dom';
import StudioButton from '../common/StudioButton';

export default function DocumentNextStep({ step, href, focusTarget, compact = false }) {
  if (!step) return null;
  return <div className="sx-document-next" role="group" aria-label="Next step">
    {compact ? (
      <details key={step.title}>
        <summary>
          <Info size={16} aria-hidden="true" />
          <strong>{step.compactTitle || step.title}</strong>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <p>{step.detail}</p>
      </details>
    ) : <div><strong>{step.title}</strong><p>{step.detail}</p></div>}
    {step.label && href && <Link className="studio-button" to={href}>{step.label}<ArrowRight size={16} aria-hidden="true" /></Link>}
    {step.label && focusTarget && <StudioButton type="button" size="sm" variant={compact ? "ghost" : "outline"} trailingIcon={ArrowRight} onClick={() => document.getElementById(focusTarget)?.focus()}>{step.label}</StudioButton>}
  </div>;
}
