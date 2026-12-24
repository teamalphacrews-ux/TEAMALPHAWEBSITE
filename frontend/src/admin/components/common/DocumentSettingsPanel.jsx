import { Settings2 } from 'lucide-react';
import './documentEditorControls.css';

export function DocumentSettingsGroup({ title, children }) {
  return <section className="document-settings-group">
    <h3>{title}</h3>
    {children}
  </section>;
}

export default function DocumentSettingsPanel({ children, title, onReveal }) {
  return (
    <div className="studio-document-settings-panel" onInvalidCapture={event => {
      if (!event.currentTarget.closest('[hidden]')) return;
      event.preventDefault();
      const input = event.target;
      onReveal();
      requestAnimationFrame(() => { if (input.isConnected) input.focus(); });
    }}>
      <h2 className="document-settings-heading"><Settings2 className="document-section-icon" size={19} aria-hidden="true" />{title}</h2>
      {children}
    </div>
  );
}
