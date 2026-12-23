# Local MongoDB for Test Data Lab

Migrated on 2026-10-04 (local time). Test Data Lab uses database `qbo-support-lab` on `127.0.0.1:27017` in the authenticated `qboDatabase` Windows service, which belongs to this app alone. Its account `test_data_lab` has read/write access only to this database. The listener accepts localhost connections; authentication remains enabled.

The service starts automatically with Windows. Everything it needs is on C:. Programs: `C:\Program Files\MongoDB` (JE's history archive runs its own separate database from the same program folder). Settings, log and data: `C:\ProgramData\qbo-database`. The database administrator login is in `%LOCALAPPDATA%\TestDataLab\qbo-database-admin.json`; never expose or commit it. Do not stop or reconfigure the service as part of ordinary app startup.

On 2026-12-23 the owner had it moved from the shared `DLsocialMongoDB` service on D: into this one. All 168,903 records, 43 collections, indexes and options were identical before and after. The old files on D: were left untouched and are no longer used.

**Do not rename the replica set.** Its internal label is still `dlsocial-local`, at `localhost:27017`. `deployment()` in `business-storage-setup.js` hashes both into the saved setup approvals, and the agent login is bound to the same address, so a different label or host makes the app refuse company work.

The ignored root `.env` contains the local connection credential. Normal app startup remains `npm run dev`. QuickBooks production access is unchanged and still requires the internet.

## Migration and verification

Fourteen Atlas collections and all 139 source records were copied, including users, saved QuickBooks authorizations, cases/plans, company memberships, checkpoints, and audit history. Records and indexes matched the source snapshot exactly before cutover. A local-only migration audit entry was written and read back through the running app; that entry was absent from Atlas. App health and saved QuickBooks connection-status reads returned HTTP 200. No QuickBooks mutation or new OAuth flow was performed.

Protected source snapshots, checksums, the original environment backup, local credentials, verification receipts, and a post-migration `mongodump` archive are under `%LOCALAPPDATA%\TestDataLab\database-migration-20261004`. Never expose or commit that folder. Atlas remains an old recovery copy; new app writes go only to this PC. Do not switch back to Atlas without reconciling newer local records.

## Backups and recovery

Since 2026-12-23 (new Windows on this PC), the Windows task `qbo Database Backup` backs up `qbo-support-lab` every day at 03:00, or at the next chance if the PC was off. It runs `%LOCALAPPDATA%/TestDataLab/database-backups/backup.cjs`, which dumps the database to that folder, restores the dump into a throwaway local database, compares the record count of every collection, and only then keeps it. The newest 14 are kept. `status.json` there holds the last result, and a failure leaves `qbo backup problem.txt` on the owner's desktop. `README.txt` there has the recovery steps. The archives contain private sign-in and QuickBooks tokens: never expose or commit them.

The live data and these backups are on the same drive, so they do not protect against losing that drive.

The migration also created `local-after-migration.archive.gz`, containing just Test Data Lab. To recover, restore a verified archive into an isolated database first, verify records and indexes, and then authorize a cutover. Backups stored on this PC do not protect against loss of the whole PC.
