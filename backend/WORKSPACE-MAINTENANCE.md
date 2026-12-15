# Workspace maintenance safety block

The archive gate protects reset, replace-restore, integration resume and deletions
that require exclusive access (including quotes and projects). A draft invoice
uses separate eligibility checks for issuance, sharing, payment, delivery and
quotation links.

An expired lease does not prove that its process stopped. A partitioned or paused
process could still have submitted an old database command. Do not clear the flag
while an old process, request, worker or database transaction may still be running.

## Commercial Studio X OS

Each shared operation starts with a passive lease. Only reviewed read routes
and worker scans may continue in this phase. Before a write or provider call
the backend must promote the same unexpired lease in the same studio and
revision to active. New routes default to active. Keep any raw writes or
external calls inside an active operation, including on read routes.

- Expired passive leases in the current revision are reclaimed automatically
  on the next admission. The read-only owner status check ignores them.
- An expired active lease blocks exclusive work until its exact operation
  releases it. The server retries failed releases without repeating the work.
  Check status again after a slow request finishes or connectivity returns.
- A pre-upgrade lease with no phase, an existing `uncertainReaders` flag or
  an abandoned active lease cannot be cleared safely by a timeout or restart.
  Use the verified offline procedure below if the block persists.

Drain old API and worker processes when upgrading. An older version can
still turn any expired lease into a persistent flag. Normal shared work and
the optional business backup can continue during a block unless upload
cleanup is pending or the workspace has reached its reader limit.

An owner reporting `WORKSPACE_UNCERTAIN_READERS` can supply the support
reference from Settings → Data management → Reset studio data. It contains the
workspace ID and reset revision, separated by a slash. Check both against the
registry. The optional JSON download is not an independent database backup.
For `WORKSPACE_BUSY`, wait for the current operation to finish and recheck the
status instead of applying this repair.

1. Use the commercial registry environment with `SAAS_ENABLED=true` and its private
   `MONGO_URI`. Verify the affected studio ID and owner in the registry. From
   `backend/`, inspect only that ID with
   `node scripts/reconcileStudioMaintenance.js --workspace=<24-hex-id>`.
2. Arrange a maintenance window, stop traffic and every API and worker instance
   including old deployments. Confirm outstanding database operations and
   transactions have ended. Verify an independent database backup.
3. Repeat the inspection. Stop if maintenance is active, any readers are still
   current, or the revision has changed. Only after verifying these conditions
   may the operator append `--apply --revision=<observed-revision> --all-processes-stopped --backup-verified`
   to the inspection command. This clears the verified studio's expired reader
   state. It does not start a reset or remove any studio records.
4. Confirm the inspection now returns `blocked: false`. Start the approved
   backend, check health and have the owner reopen Settings → Data management.
   Only the owner can confirm a reset.

## Personal installation recovery

1. Stop traffic and stop every backend instance and worker for this personal
   installation, including any older deployment. Wait for all in-flight database
   writes and transactions to finish or abort.
2. Confirm the selected MongoDB database is the personal installation, not a
   separate database named studio_<workspace ID>. Make an independent database
   backup before any manual repair.
3. Inspect the singleton in the studioarchivestates collection. With all old
   processes stopped, an authorized database operator may run:

   db.studioarchivestates.updateOne(
     { _id: "legacy", uncertainReaders: true },
     {
       $set: { uncertainReaders: false, readers: [] },
       $unset: { maintenanceToken: 1, maintenanceUntil: 1 }
     }
   )

   Leave dataVersion and integrationsPaused unchanged. Do not change other
   collections or any SaaS registry/workspace database.
4. Start only the approved backend version. Confirm health and owner recovery
   status, then make a fresh encrypted archive before retrying maintenance.

There is intentionally no API to auto-clear uncertain readers. Owner password
verification, confirmation text and the mandatory safety snapshot remain required
after operator recovery.
