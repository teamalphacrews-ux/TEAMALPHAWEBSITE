# Workspace maintenance safety block

The archive gate persistently blocks reset, replace-restore and integration resume
if any shared reader lease expires before it is released. Normal shared work can
continue. Restarting the backend does not clear this block.

An expired lease does not prove that its process stopped: a partitioned or paused
process could still have submitted an old database command. Do not clear the flag
while an old process, request, worker or database transaction may still be running.

## Commercial Studio X OS

The owner dialog checks for an expired operation before it accepts confirmation.
An operator must establish that all old processes have stopped before removing
the block. Normal work and the optional business backup can continue while the
studio is blocked, except during unfinished upload cleanup.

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
