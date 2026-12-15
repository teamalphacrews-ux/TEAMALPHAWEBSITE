import StudioButton from '../common/StudioButton';
import { OperationsModal } from './OperationsUI';

export default function RecordArchiveDialog({ kind, label, retention, restore = false, busy, onClose, onConfirm }) {
  const action = restore ? 'Restore' : 'Archive';
  return <OperationsModal
    title={`${action} ${kind}?`}
    description={label}
    onClose={onClose}
    busy={busy}
    footer={<>
      <StudioButton type="button" variant="ghost" onClick={onClose} disabled={busy}>Cancel</StudioButton>
      <StudioButton type="button" variant="primary" loading={busy} onClick={onConfirm}
        loadingLabel={`${restore ? 'Restoring' : 'Archiving'} ${kind}`}>{action} {kind}</StudioButton>
    </>}
  >
    <p>{retention}</p>
  </OperationsModal>;
}
