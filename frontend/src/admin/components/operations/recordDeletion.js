const targets = {
  quote: { path: "/api/studio/quotations", version: "revision" },
  invoice: { path: "/api/invoices", version: "editVersion" },
  project: { path: "/api/studio-projects" },
};

export function deviceDraftBlock(draft) {
  if (!draft.online) return "Reconnect before deleting this record.";
  if (!draft.enabled) return "";
  if (draft.status === "loading" || draft.status === "saving") return "Checking the copy on this device…";
  if (draft.candidate || draft.status === "uncertain" || (draft.status === "local" && !draft.isCurrent)) {
    return "Review the draft saved on this device before deleting this record.";
  }
  return "";
}

// The server also checks linked records and delivery history that the editor cannot see.
export function deletionBlock(kind, record) {
  if (!Object.hasOwn(targets, kind) || typeof record?._id !== "string" || !/^[a-f\d]{24}$/i.test(record._id)) {
    return "Reopen the saved record before deleting it.";
  }
  const { version } = targets[kind];
  if (version && record[version] != null &&
    (!Number.isSafeInteger(record[version]) || record[version] < (kind === "quote" ? 1 : 0))) {
    return "Refresh this record to check its latest version before deleting it.";
  }
  if (kind === "quote" && (
    record.status !== "Draft" || record.sharedAt || record.linkRevokedAt || record.linkExpiresAt ||
    record.acceptedAt || record.invoiceId || record.invoiceGeneratedAt || record.cancelledAt || record.archivedAt ||
    record.deliveryTasksCreatedAt || record.pendingProductionTemplate ||
    (record.emailConfirmationStatus && record.emailConfirmationStatus !== "none") ||
    record.timeline?.some(event => !["created", "linked", "revised"].includes(event.kind)) ||
    record.history?.some(entry => entry.status && entry.status !== "Draft")
  )) return "Only unshared draft quotes without client or invoice history can be deleted. Archive this quote to keep its history.";
  if (kind === "invoice") {
    if (record.status === "Paid" || record.advancePaid > 0 || record.testCheckout?.receipts?.length) {
      return "Invoices with recorded payments must stay in your records.";
    }
    if (record.status === "Cancelled" || record.documentStatus === "Cancelled") return "Cancelled invoices are kept for your records.";
    const delivery = record.scheduledDelivery?.state;
    if (delivery === "scheduled") return "Cancel scheduled delivery in Invoice settings before deleting this draft.";
    if (["sending", "unknown", "sent"].includes(delivery)) return "This invoice may already have been sent. Check Delivery history before continuing.";
    if (record.documentStatus !== "Draft" || record.approvedAt || record.sharedAt || record.linkRevokedAt || record.sourceQuotation) {
      return "Only unissued, unshared drafts without a source quotation can be deleted. Use Cancel invoice to close this invoice and keep its history.";
    }
  }
  return "";
}

export function deletionError(error) {
  const data = error?.response?.data;
  if (data?.code === "WORKSPACE_UNCERTAIN_READERS") {
    return "An earlier studio operation may still be running. Try again shortly. If deletion stays blocked, ask the owner to check reset status in Settings → Data management and share the reference with Studio X OS support. No reset is needed.";
  }
  return [data?.error, data?.message, data?.msg].find(value => typeof value === "string" && value.trim()) ||
    "Deletion could not be confirmed. Refresh the list before trying again.";
}

export async function deleteRecord(kind, record, request) {
  const blocked = deletionBlock(kind, record);
  if (blocked) throw new Error(blocked);
  const { path, version } = targets[kind];
  const query = version && record[version] != null ? `?${version}=${record[version]}` : "";
  const result = await request("delete", `${path}/${record._id}${query}`);
  // A proxy can return a 200 HTML fallback. Only the matching server acknowledgement counts.
  if (result?.deletedId !== record._id) throw new Error("Deletion was not confirmed.");
}
