# Deletion procedure

How a student or a teacher gets their data deleted (Québec Law 25, s. 28 and 32; requirements R165, R167; card
#81). What deletion covers is every item of the [inventory](inventory.md) that points to the account; how long
anything else is kept is [retention.md](retention.md); the backup side is [backup-retention.md](backup-retention.md).
Fifth Copy never asks for an email or any new personal information to delete data (ADR 0009).

## Self-service

Anyone with a desk (an account, or a guest whose cookie still resolves) deletes their own data in the app:

1. `/settings`, section **ACCOUNT**, button **DELETE MY DATA** (`SUPPRIMER MES DONNÉES`).
2. The dialog lists what goes and asks the person to type their username (a guest, or an account that signs in
   only with GitHub, Discord or Google, types `DELETE`). A wrong word deletes nothing.
3. The `deleteMyData` action (`src/features/identity/actions/delete-my-data.ts`) checks who is asking from the
   session or the signed guest cookie, never from the form, then runs `deleteUser`: every feature's deletion step
   and the account row in one transaction, then the avatar files. Nothing is half deleted: a failure rolls back.
4. The person is signed out on the spot (session, guest, theme and language cookies cleared) and lands on the home
   page, which shows the final notice in French and in English.

## Assisted request

For a student who lost access (forgot the password and the recovery code, lost the device that held the guest
cookie) or who prefers to ask:

1. The student asks their teacher (or the school office). They do not write to us and give no new information.
2. The teacher confirms the student's identity in class, in person: the student shows the username or the typist
   name on a device where it still shows, or the teacher recognises the account from their class (lobby roll,
   results). When identity cannot be confirmed, nothing is deleted and the teacher says so to the student.
3. The teacher sends the person in charge the username or typist name, never the student's real name, and says
   the identity was confirmed.
4. The person in charge runs the operator script **inside the web container** (`railway ssh --service web`), the
   only place where the avatar volume is mounted (`AVATAR_DIR=/data/avatars`, ADR 0014, 0019); see the
   [runbook](../ops/runbook.md) for the Railway shell and `DB_GUARD_ALLOWED_HOSTS`:
   ```
   npx tsx scripts/delete-user.ts <username|typist name|id> --yes
   ```
   It runs `scripts/db-guard.sh` first, refuses without `--yes`, refuses when `AVATAR_DIR` is unset or not a
   directory, finds exactly one account (several matches: pass the id), refuses when that account has a stored
   picture whose files are not under `AVATAR_DIR` (nothing is deleted; `--avatar-files-gone` overrides this only
   for an account whose files are known to be gone, such as one deleted again after a restore), runs the same `deleteUser` core as the
   settings action and prints only the deleted user id. Run from a local checkout, it cannot reach the avatar
   volume and stops before deleting anything.
5. The person in charge keeps the printed id and the date in the private request record (never in this repo, an
   issue or a log) until the backup window has passed ([backup-retention.md](backup-retention.md)).

The same script deletes an account for a serious conduct case ([moderation.md](moderation.md), step 5), after
telling the teacher or school.

## Who handles it

The person in charge of the protection of personal information ([responsible.md](responsible.md)) handles every
assisted request and runs the script. Students reach them only through their teacher or school office; teachers,
schools and parents through the contact published on `/privacy`.

## Response time

Requests are answered within 30 days, the legal maximum (Law 25, s. 32). Our target is 7 days. Self-service deletion is
immediate.

## What remains

Nothing personal remains in the live system: the account row, its settings, recovery code, sign-in links, reset
codes, lobbies it hosts, its race results, keystrokes, daily stats, medals, personal bests and avatar files are
deleted. Other players keep their own rows of a race the person was in; a race the person hosted keeps the other
players' rows and loses its host. Live race data in Redis is not deleted by hand: every key carries a short TTL and
expires on its own (ADR 0008). Copies inside backups stay until the backup window ends (14 days,
[backup-retention.md](backup-retention.md)); they are never restored back into use without deleting the account
again first.

## How the requester is informed without email

- Self-service: the final notice on the home page, in French and in English, says the data was deleted and that
  backup copies are gone within 14 days.
- Assisted request: the person in charge tells the teacher (or school office) who sent the request, through the
  channel the request came by; the teacher tells the student in class. If the account could not be found, the
  teacher is told so and nothing else.
- Anyone can check: the username no longer signs in, and a deleted username can be taken again.
