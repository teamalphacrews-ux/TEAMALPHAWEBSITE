import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import StudioButton from "../common/StudioButton";
import { OperationsModal } from "./OperationsUI";
import { WorkspaceError } from "./WorkspaceUI";
import { workspaceRequest } from "./workspaceData";
import { deleteRecord, deletionBlock, deletionError } from "./recordDeletion";

export default function RecordDeleteDialog({ kind, record, label, blocked, children, onClose, onDeleted }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(false);
  const deleting = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const reason = deletionBlock(kind, record) || blocked;

  async function confirm() {
    if (deleting.current || reason) return;
    deleting.current = true;
    setPending(true);
    setError("");
    try {
      await deleteRecord(kind, record, workspaceRequest);
    } catch (requestError) {
      deleting.current = false;
      if (mounted.current) {
        setError(deletionError(requestError));
        setPending(false);
      }
      return;
    }
    if (!mounted.current) return;
    toast.success(`${label} moved to the Recovery bin.`);
    onDeleted();
  }

  return <OperationsModal
    title={reason ? `Cannot delete ${kind}` : `Delete ${kind}?`}
    description={label}
    onClose={onClose}
    busy={pending}
    footer={<>
      <StudioButton type="button" variant="ghost" onClick={onClose} disabled={pending}>{reason ? "Close" : "Cancel"}</StudioButton>
      {!reason && <StudioButton type="button" variant="destructive" loading={pending}
        loadingLabel={`Deleting ${kind}`} onClick={confirm}>{`Delete ${kind}`}</StudioButton>}
    </>}
  >
    {reason ? <p>{reason}</p> : <>
      <p>The studio owner can restore this {kind} from Settings → Data management → Recovery bin.</p>
      {children}
    </>}
    <WorkspaceError error={error} />
  </OperationsModal>;
}
