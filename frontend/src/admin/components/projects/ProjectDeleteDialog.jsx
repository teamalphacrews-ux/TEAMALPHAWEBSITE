import { useOfflineDraft } from "../../../offline/OfflineDrafts";
import RecordDeleteDialog from "../operations/RecordDeleteDialog";
import { deviceDraftBlock } from "../operations/recordDeletion";

export default function ProjectDeleteDialog({ project, noteDraft, hasUnsavedNote, onClose, onDeleted }) {
  // Directory actions also need to check for an unpublished note on this device.
  const directoryDraft = useOfflineDraft({ kind: "project-note", recordId: project._id, value: { body: "" }, enabled: !noteDraft });
  const blocked = hasUnsavedNote ? "Save your project note before deleting this project."
    : deviceDraftBlock(noteDraft || directoryDraft);
  return <RecordDeleteDialog kind="project" record={project} label={project.name || "Untitled project"}
    blocked={blocked} onClose={onClose} onDeleted={onDeleted}>
    <p>Linked enquiries stay in the studio. Archive projects with linked records or production work to keep their history.</p>
  </RecordDeleteDialog>;
}
