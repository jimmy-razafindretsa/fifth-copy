# Backup retention

How long deleted data survives in backups, and how a deletion is confirmed purged (Québec Law 25; card #81). The
mechanism and location are ADR 0019 ("Backups", #705); the 14-day period is the one of
[retention.md](retention.md), which the privacy page reads. Operator steps: [docs/ops/backup-restore.md](../ops/backup-restore.md).

## Window

**14 days.** A deleted account is gone from every backup once 14 days have passed after its deletion. The privacy
page and the final notice of "Delete my data" promise this window.

## What is backed up

- The Postgres database (its whole Railway volume): accounts, results, stats, settings.
- The avatar volume (`avatars`, ADR 0014): the stored pictures.
- Redis is not backed up: it holds no durable data and its keys expire on their own (ADR 0008).

## Encryption at rest

Railway encrypts volume backups at rest (AES-256, Railway-held keys), like the live volumes.

## Rotation

One **Daily** schedule per volume. Railway keeps each daily backup 6 days, then deletes it, so the 6-day rotation
sits inside the 14-day window. Weekly and monthly schedules, point-in-time recovery and backup locks stay off: each
would keep copies past the window. A manual backup is deleted the same day, and so is the restore drill's
temporary Postgres service with its volume. Backups are never edited one by one: deleted data ages out with the
rotation (ADR 0019, #403).

## Where backups live

Inside Railway, attached to each volume, in the same project, environment (`production`) and region (`sfo`, US
West) as the live data: the same provider and the same jurisdiction, not a separate bucket or provider. Hosting
outside Québec is assessed under s. 17 by the PIA ([pia.md](pia.md#transfer-outside-québec-s-17), risk 6). The owner
decided on 2026-11-03 to move the project to region `us-east` (#781); until that card is done the region is `sfo`.

## Restore drill

Once a term (after the first drill of 2026-11-16), as written in
[docs/ops/backup-restore.md](../ops/backup-restore.md) section 3: the database is rebuilt in a temporary service,
checked, then deleted the same day.

## A restore after deletions

A restore brings back accounts deleted after the backup was taken. Before the app reopens, the operator deletes
them again: every deletion leaves one structured line `{ "event": "user.deleted", "userId": "<id>" }` (the web
log for self-service, the operator's terminal for `scripts/delete-user.ts`, kept with the request record), and
`scripts/delete-user.ts <id> --yes` is run for every id deleted after the backup's date stamp. When only Postgres
was restored, the avatar files of those accounts went with the first deletion: the script then refuses an
account whose picture it cannot find, and the operator adds `--avatar-files-gone` for that id.

## How a deletion is confirmed purged

1. The deletion date is the time of its `user.deleted` line (or the date the operator recorded with the id).
2. On or after that date plus 14 days, the operator opens the **Backups** tab of the `Postgres` service and of
   the web service's `avatars` volume and checks that the oldest backup listed is dated after the deletion, and
   that no backup is locked and no manual backup is left.
3. If both hold, the deletion is purged from the backups; for an assisted request the operator notes "purged"
   with the date in the private request record. If not, the operator deletes the offending manual or locked
   backup and checks again.

An automatic confirmation job comes with the job records of epic #311; until then the check above is manual.
