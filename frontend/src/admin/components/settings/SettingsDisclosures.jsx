import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

const DisclosureContext = createContext(null);

// Keep fields mounted so changing groups never drops edits or pending uploads.
export function SettingsDisclosures({ children, initialTitle, register }) {
  const [active, setActive] = useState(null);
  const pendingInvalid = useRef(false), reportingInvalid = useRef(false);
  const revealInvalid = event => {
    if (reportingInvalid.current) return;
    // reportValidity dispatches every invalid input. Reveal only the first one.
    event.preventDefault();
    if (pendingInvalid.current) return;
    pendingInvalid.current = true;
    const input = event.target;
    const group = input.closest('[data-settings-group]');
    if (group) setActive(group.dataset.settingsGroup);
    const template = input.closest('[data-settings-template][hidden]');
    if (template) template.dispatchEvent(new CustomEvent('studio-settings-reveal-template', { bubbles: true, detail: template.dataset.settingsTemplate }));
    for (let parent = input.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS') parent.open = true;
    }
    requestAnimationFrame(() => {
      pendingInvalid.current = false;
      if (!input.isConnected) return;
      input.focus();
      reportingInvalid.current = true;
      input.reportValidity();
      reportingInvalid.current = false;
    });
  };
  return <DisclosureContext.Provider value={{ active, setActive, initialTitle, register }}><div className="settings-disclosures" onInvalidCapture={revealInvalid}>{children}</div></DisclosureContext.Provider>;
}

export function SettingsGroup({ title, description, children, defaultOpen = false, className = '' }) {
  const id = useId(), context = useContext(DisclosureContext);
  const [localOpen, setLocalOpen] = useState(defaultOpen);
  const button = useRef(null);
  const register = context?.register;
  const setActive = context?.setActive;
  useLayoutEffect(() => register?.({
    id, title, button: button.current, show: () => setActive(id),
  }), [register, id, title, setActive]);
  const requested = context?.initialTitle === title;
  const initiallyOpen = context?.initialTitle ? requested : defaultOpen;
  const open = context ? (context.active === null ? initiallyOpen : context.active === id) : localOpen;
  useEffect(() => {
    if (!requested) return;
    button.current?.focus({ preventScroll: true });
    button.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [requested]);
  const toggle = () => context ? context.setActive(open ? '' : id) : setLocalOpen(value => !value);
  return <section className={'settings-group settings-disclosure ' + className} data-settings-group={id}>
    <h2 className="settings-disclosure-heading">
      <button type="button" ref={button} aria-labelledby={id + '-title'} aria-describedby={description ? id + '-description' : undefined} aria-expanded={open} aria-controls={id + '-content'} onClick={toggle}>
        <span><strong id={id + '-title'}>{title}</strong>{description && <small id={id + '-description'}>{description}</small>}</span>
        <ChevronDown size={18} className="settings-disclosure-chevron" aria-hidden="true" />
      </button>
    </h2>
    <div className="settings-group-content" id={id + '-content'} role="region" aria-labelledby={id + '-title'} hidden={!open}>{children}</div>
  </section>;
}
