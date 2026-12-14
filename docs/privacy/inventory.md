# Personal information inventory

Every piece of personal information Fifth Copy collects or produces about its users, why it exists, where it lives
and what removes it. Card #71 (epic #29). Requirements: R1, R152, R164. Index: [README](README.md).

Users are students aged 12 to 17. Most of them play as guests: a random typist name and typing statistics tied to a
cookie, nothing that names them. Fifth Copy never asks for an email address, a real name, a birth date or a school
(ADR 0009). An approved avatar is seen by three audiences only (ADR 0022): its owner, the members of the same live
room (the race server answers, `shareLobby`), and anyone who raced in the same race, for 24 h after that race ended.
A viewer's browser keeps a picture it was served in its own private cache (ADR 0014 headers: `private`, one year), so
that copy can outlive the viewer's access; Fifth Copy keeps no copy anywhere else. The operator also sees a picture
when it is held for review or reported, only to check it against the rules ([moderation.md](moderation.md)).

How to read this table:
- **Necessity** answers Law 25 s. 5: collect only what the stated purpose needs. "Needed" means the feature cannot
  work without it; "Optional" means the student chooses to give it.
- **Retention** links to [retention.md](retention.md), the only place where periods are decided.
- **Where** names the schema file and `Model.field` (field lists live only in `prisma/schema/*.prisma`), a code path,
  or "outside the app".
- **Status**: "in schema" exists today; "planned #n" is designed in ARCHITECTURE 9.2 and arrives with that card.
- When this table and the schema disagree, the schema is right and this file is fixed in the same PR.
  `scripts/privacy-inventory-check.ts` (`scripts/check.sh privacy`) fails when a Prisma model is missing here.

## Inventory

| Data | Purpose | Necessity (Law 25 s. 5) | Retention | Where | Deleted by | Status |
|---|---|---|---|---|---|---|
| Account id (guest or account) | Link a player's results and settings to one row | Needed: every other row hangs on it | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `User.id` | #81 (delete my data), #86 (inactive guests) | in schema |
| Guest cookie `fc_guest` | Recognise a guest's browser without a password; holds the signed account id only | Needed for guests | [Guest cookie](retention.md#periods) | browser cookie, `src/server/auth/guest-cookie.ts` | #81 clears it; expires on its own | in code |
| Typist name | Public display name in lobbies, races and results | Needed: players must tell desks apart; guests get a generated name | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `User.typistName` | #81, #86 | in schema |
| Username | Sign-in name chosen by students who create an account | Optional: only for students who want an account | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `User.username`, `User.usernameNormalized` | #81 | in schema |
| Password hash | Check the password at sign-in (Argon2id, the password itself is never stored) | Needed for username accounts | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `User.passwordHash` | #81 | in schema |
| Recovery code hash | Let a student without email recover an account | Needed for username accounts (no email, ADR 0009) | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `RecoveryCode` | #81 | in schema |
| Teacher reset codes | Let a lobby host give a student who lost a password a single-use, 30-minute reset code (#788); each row is also the audit record: student, issuing host, room code, issue, expiry and use times. Only the Argon2id hash of the code is stored. Only accounts the owner flags as teachers (`User.isTeacher`, set by `scripts/grant-teacher.ts`) may issue one | Needed: no email exists to reset a password (ADR 0009); the audit lets a reset be traced to the adult who issued it | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `PasswordReset`, `User.isTeacher` | #81 (cascade with the student; the issuer link is cleared), purge of old rows #86 | in schema |
| OAuth provider id | Sign in with GitHub, Discord or Google: provider name and provider account id | Optional: only students who choose a provider | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `OAuthAccount` | #81, #828 | in schema |
| Session cookie and token version | Keep a signed-in student signed in; the version revokes old sessions | Needed for accounts | [Session cookie](retention.md#periods) | browser cookie (Auth.js JWT, #38), `prisma/schema/identity.prisma` `User.tokenVersion` | sign-out, expiry, #81 | planned #38 (cookie), in schema (version) |
| Avatar file | Picture shown to its owner, live room mates and race mates for 24 h after the race ends (ADR 0022; kept in the viewer's browser cache, ADR 0014); uploaded or imported from GitHub, Discord or Google | Optional | [Avatars](retention.md#periods) | `AVATAR_DIR` private volume (ADR 0014), `prisma/schema/identity.prisma` `User.avatarKey` | #64 (rejected pictures), #81 | in schema |
| Avatar status | Hide a picture until it is approved (`PENDING`, `REJECTED`) | Needed while avatars exist | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `User.avatarStatus` | #81 | in schema |
| Clerk outfit | The look of the student's 3D clerk on the landing, the podium and later the locker (hair, glasses, hat, clothes, face, hair colour ids, #687) | Optional, cosmetic: a fixed per-desk outfit replaces it | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `User.outfit` | #81, #86 | in schema |
| Preferences | Language, theme, keyboard layout, sound, machine skin, daily goal (minutes, #968) and other settings | Needed for the settings the student picks | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `Preference`; browser cookies (`src/features/preferences/cookie.ts`) | #81 | in schema (table), in code (cookies) |
| Locker seen cookie `fc_locker_seen` | Clear the Home menu's `<n> NEW` tag once this browser opened the locker (#943); holds the catalogue ids of the `NEW` items only (`glasses:square,hat:kepka`), checked against a fixed list, nothing about the person | Cosmetic, first-party; no identity is read or created to write it | One year (cookie max-age) | browser cookie, `src/features/identity/actions/mark-locker-seen.ts` | expires on its own; clearing the browser's cookies | in code |
| Account dates | Know when an account was created and last used, to delete inactive guests | Needed for the guest purge | [Accounts](retention.md#periods) | `prisma/schema/identity.prisma` `User.createdAt`, `User.lastSeenAt` | #81, #86 | in schema |
| Lobby record | Who hosts a lobby, its room code and state | Needed to run a lobby | [Lobbies](retention.md#periods) | `prisma/schema/lobby.prisma` `Lobby.hostUserId`, `Lobby.code` | #143 (expiry sweep), #81 (cascade) | in schema |
| Invite tokens | Single-use links a host sends to join a private lobby | Needed for private lobbies | [Invites](retention.md#periods) | Redis `invite:<token>` (ADR 0008) | TTL, first use | planned #143 |
| Live room state | Who is at which desk, progress and position during a race | Needed to run a race | [Live rooms](retention.md#periods) | Redis room hash, presence and resume keys (ADR 0008) | TTL | in code |
| Race results | Speed, accuracy, rank and time of each finished race, flags for suspicious races | Needed for results, history and stats; also the typist census (ADR 0023): speed and accuracy of typists with 3 or more counted races, read on the server into smoothed population shapes and the viewer's own percentile, shown only from 30 typists, never a count, an id or another typist's figure | [Accounts](retention.md#periods) | `prisma/schema/race.prisma` `Race`, `RaceResult` | #81 | in schema |
| Raw keystrokes | Every key and its timing in one race, for per-key stats and anti-cheat review | Needed for 30 days only, then rolled up | [Raw keystrokes](retention.md#periods) | `prisma/schema/race.prisma` `RaceKeystrokes` | `stats.purge` worker job (#315, shipped), #81 | in schema |
| Race speed curves (#952) | The desk's clean speed through one race, at most 60 points, so the Dawn report can draw every player's line (ADR 0027). Shown to others only when they raced in that race or hosted it (the host at race time, `Race.hostUserId`, which also records who hosted each race and is cleared when that account is deleted); never for a flagged result; a bot's line is a flat simulated one; never read from another student's raw keystrokes | Needed for the Dawn report graphs, 30 days only | [Race speed curves](retention.md#periods) | `prisma/schema/race.prisma` `RaceResult.wpmSeries`, `Race.hostUserId` | `stats.purge` worker job (cleared after 30 days), #81, #86 | in schema |
| Daily character stats | Hits, errors and summed timing per expected character and keyboard layout per day (heatmap, tips); daily sums only, never a keystroke (ADR 0024) | Needed for the stats page | [Accounts](retention.md#periods) | `prisma/schema/stats.prisma` `CharStatDaily` | #81 | in schema |
| Daily letter-pair stats | Hits, errors and summed timing per expected letter pair per day (the letter-pair docket of the stats page); daily sums only, never a keystroke (ADR 0024) | Needed for the stats page, 90 days only | [Daily letter-pair stats](retention.md#periods) | `prisma/schema/stats.prisma` `BigramStatDaily` | `stats.purge` worker job (#315, shipped), #81 | in schema |
| Personal bests | Best clean speed (and its accuracy, race and date) per text language, text type and text length, raised only by a better counted, unflagged result (#999 C41, ADR 0016) | Needed for the stats page and the Dawn report headline | [Accounts](retention.md#periods) | `prisma/schema/stats.prisma` `PersonalBest` | #81 (cascade with the account), #86; guest merge carries it (ADR 0009) | in schema |
| Achievements | Medals earned (a stable medal id) and when, each at most once, never from a flagged result (#999 C35) | Needed for the medals feature | [Accounts](retention.md#periods) | `prisma/schema/stats.prisma` `Achievement` | #81 (cascade with the account), #86; guest merge carries it (ADR 0009) | in schema |
| Job records | Background jobs may carry an account id as an argument (for example "roll up this player's day") | Needed while a job runs | [Job records](retention.md#periods) | `prisma/schema/jobs.prisma` `JobRun` (ADR 0011) | #81 deletion step, job cleanup | planned (ADR 0011) |
| Request logs and IP addresses | Find errors and abuse: app log lines (opaque ids, counts, durations, `error.report` lines from the servers and browser error reports through `/api/errors`), and Railway's edge HTTP logs, which record the source IP address, user agent and path of every request | Needed for security, kept short | [Logs](retention.md#periods) | Railway logs of the web, worker and race-server services (ADR 0019); app lines from the in-repo loggers with forbidden fields redacted ([ADR 0028](../adr/0028-logging-and-error-reporting.md)) | Railway log retention of the plan | app lines in use; error reports #421, #1009 |
| Rate-limit counters | Slow down password guessing and floods; may be keyed by IP address or account | Needed for security | [Rate limits](retention.md#periods) | Redis counters (ADR 0008) | TTL | planned #207 |
| Backups | Restore the service after a failure; contain a copy of every database row and avatar file | Needed to avoid losing everyone's data | [Backups](retention.md#periods) | Railway volume backups of the Postgres and `avatars` volumes, same project and region (`sfo`) as the data (ADR 0019), see [backup-retention.md](backup-retention.md) | daily schedule, each copy kept 6 days (#705), #81 | in use (#705) |
| Moderation log | Record moderation decisions: date, account id, case type, decision, appeal outcome | Needed to apply rules fairly and answer appeals | [Moderation log](retention.md#periods) | outside the app: kept privately by the operator ([moderation.md](moderation.md)) | the operator, by hand | in use when moderation starts |
| Requests to the person in charge | Access, correction or deletion requests forwarded by a teacher or school | Needed to answer within 30 days | [Requests](retention.md#periods) | outside the app: the person in charge's mailbox ([responsible.md](responsible.md)) | the person in charge, by hand | in use at launch |

Nothing in this table is sold, shared for advertising or sent to an analytics service. GitHub, Discord and Google receive only
what the student's own sign-in sends them; see [pia.md](pia.md) for every flow.

## Non-personal models

Prisma models that hold no personal information. A model moves to the table above as soon as it gets a field that
points to a person.

- `JobRun`: one row per background job run (ADR 0011, #733): job name, start and finish times, status and the error
  message of a failed run. Jobs act on personal data (purges, expiry) but a run row never names a person; job code must not
  put personal data in its error messages.
- `Text`: race texts and passages with language, source and licence (#346). Texts come from public-domain sources and
  teachers; they record a source, not the account that added them. If a teacher's name is ever stored as an author,
  add a row above.
