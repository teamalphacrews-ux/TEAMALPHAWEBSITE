import { useSupport } from './useSupport';

export default function HelpWithError({ code, requestId, recordId }) {
  const { enabled, open } = useSupport();
  if (!enabled) return null;
  return <button type="button" className="sx-error-support" aria-haspopup="dialog" onClick={event => {
    event.currentTarget.focus({ preventScroll: true });
    open({ context: { fromError: true, code, requestId, recordId } });
  }}>Get help with this error</button>;
}
