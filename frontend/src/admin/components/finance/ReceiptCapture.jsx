import { useEffect, useId, useRef, useState } from 'react';
import { Camera, Paperclip, X } from 'lucide-react';
import { prepareReceipt } from '../../../utils/receiptImage';
import StudioButton from '../common/StudioButton';

export default function ReceiptCapture({ file, onChange, disabled = false, existing = false, onPreparingChange }) {
  const camera = useRef(null);
  const picker = useRef(null);
  const active = useRef(true);
  const processing = useRef(false);
  const heading = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const frame = requestAnimationFrame(() => setPreview({ file, url }));
    return () => {
      cancelAnimationFrame(frame);
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const choose = async event => {
    const selected = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!selected || disabled || processing.current) return;
    processing.current = true;
    setBusy(true);
    onPreparingChange?.(true);
    setError('');
    try {
      const prepared = await prepareReceipt(selected);
      if (active.current) onChange(prepared);
    } catch (failure) {
      if (active.current) setError(failure.message);
    } finally {
      processing.current = false;
      if (active.current) {
        setBusy(false);
        onPreparingChange?.(false);
      }
    }
  };

  const imageUrl = preview?.file === file ? preview?.url : null;
  const status = busy ? 'Preparing receipt…' : file ? 'Ready to attach when you save.'
    : existing ? 'A receipt is attached. Choose a photo to replace it.' : 'Add a photo to keep the receipt with this expense.';

  return <section className="finance-receipt" aria-labelledby={heading}>
    <div className="finance-receipt-summary">
      <div><h3 id={heading}>Receipt photo</h3><p className="studio-muted" role="status">{status}</p></div>
      {imageUrl && <img src={imageUrl} alt="Selected receipt" />}
    </div>
    <div className="finance-receipt-actions">
      <StudioButton type="button" icon={Camera} disabled={disabled || busy} onClick={() => camera.current?.click()}>Take photo</StudioButton>
      <StudioButton type="button" icon={Paperclip} disabled={disabled || busy} onClick={() => picker.current?.click()}>Choose photo</StudioButton>
      {file && <StudioButton type="button" variant="icon" icon={X} label="Remove selected receipt photo" disabled={disabled || busy}
        onClick={() => { setError(''); onChange(null); }} />}
    </div>
    <input hidden ref={camera} type="file" aria-label="Capture receipt photo" accept="image/*" capture="environment" onChange={choose} />
    <input hidden ref={picker} type="file" aria-label="Choose receipt image" accept="image/*" onChange={choose} />
    {error && <p className="finance-dialog-field-error" role="alert">{error}</p>}
  </section>;
}
