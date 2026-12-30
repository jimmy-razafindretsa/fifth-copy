# Success metrics for the classroom pilot

Status: proposed

Card #431 (epic #401). Turns the four success criteria of `docs/spec/fifth-copy-spec.md` section 1 into measurable
targets for the classroom pilot (#432), which records every observation against this doc. Requirements R3, R4, R5, R6
and R99 (`work/plan/fifth-copy-requirements.md`). The owner approves the thresholds before the pilot starts; until
then this doc is `Status: proposed`.

**How to read it.** Each target has a definition, a proposed threshold (a number, a unit and a pass rule over a
stated sample), a procedure of at most 5 steps, its sources in the repository, who records it and when, and its
privacy note. Measurements use only what the product records today; what it cannot record is in
[Not measured yet](#not-measured-yet).

**Pilot scope, used by every query.** The pilot is one class with one adult host. A query reads the races the pilot
host started (`Race.hostUserId` = the host's account id, passed as `:'host'`) between the pilot's first and last day
(`:'from'`, `:'to'`, timestamps). The host's own results are left out. The queries run in a read-only `psql`
session on the production Postgres (the read URL from Railway), with the psql variables set first, for example
`\set host '<account id>'`; in a client without psql variables (Railway's query tab), type the three values in
their place. The account id is an input, never an output.

**Counted rule.** A counted result is the product's own rule (ADR 0008, `src/features/stats/queries/counted-where.ts`):
a human desk (`isBot` false), not flagged (`suspicious` false), `status` in `COUNTED_STATUSES`
(`src/features/stats/counted.ts`), in a race that ended `ALL_FINISHED` or `TIMER` (`COUNTED_RACE`,
`src/features/results/queries/counted-races.ts`). The SQL below spells the same lists; `scripts/success-metrics.test.ts`
fails if the code's lists change.

## 1. Time to race

- **Definition:** Seconds from the moment the adult opens the site's address on the classroom device to the moment
  the host presses `START` in the lobby (the button then reads `STARTING…`), with the class joining by code during
  that time. Covers sign-in, lobby creation and settings. The product cannot measure this alone: it records no page
  view and no time a visitor opened the site (no analytics, by design), so the pass rule is a timed observation by
  the adult in the room, recorded on the #432 observation sheet.
- **Proposed threshold:** Passes when at least 4 of 5 timed attempts reach `START` within 60 s of opening the site,
  and no attempt takes more than 90 s. Sample: 5 attempts by the adult in the room across the pilot, the first one on
  a device and browser that never opened the site, the others at the start of real class sessions.
- **Measured by:** timed observation (stopwatch), plus one supporting query.
  1. Open a private browser window on the classroom device; start a stopwatch as the site's address is entered.
  2. Sign in and open a lobby as the host would without help; students join by code meanwhile.
  3. Stop the stopwatch when `START` is pressed; write the seconds, the device type and the attempt number on the
     #432 sheet.
  4. After the session, run query 1 below: the median and the slowest time from lobby creation to `START`
     (`Lobby.createdAt` to `Race.startedAt`) over the pilot's lobbies, a lower bound that leaves out site load and
     sign-in. It explains a failed attempt (slow lobby or slow arrival of the class); it is not the pass rule.
- **Source:** `prisma/schema/lobby.prisma` (`Lobby.createdAt`), `prisma/schema/race.prisma` (`Race.startedAt`,
  written when the host starts, `src/features/results/actions/start-race.ts`), `src/i18n/en.ts` (the `START`
  button label).
- **Who records it and when:** the adult in the room, at each timed attempt; the owner runs query 1 after each
  pilot day; #432 consolidates the five attempts at the end of the pilot.
- **Privacy:** the timings are the adult host's own; query 1 outputs a median and a maximum over lobbies, no lobby
  code and no id.

```sql
-- Query 1: lobby creation to START, first race of each pilot lobby (seconds).
WITH firsts AS (
  SELECT l."createdAt" AS opened, min(r."startedAt") AS started
  FROM "Lobby" l
  JOIN "Race" r ON r."lobbyId" = l."id"
  WHERE r."hostUserId" = :'host' AND r."startedAt" BETWEEN :'from' AND :'to'
  GROUP BY l."id", l."createdAt"
)
SELECT count(*) AS lobbies,
       percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM started - opened)) AS median_s,
       max(extract(epoch FROM started - opened)) AS slowest_s
FROM firsts;
```

## 2. Lag-free races of 30

- **Definition:** A race of 30 typists runs on school laptops and Chromebooks without lag: the race server keeps its
  10 Hz tick (`TICK_MS` = 100 ms between two snapshots of a room; a tick is late above `TICK_LATE_MS` = 150 ms), and
  no student sees the race freeze. The server side is recorded (#422): `GET /health` `load` covers the last
  `METRICS_WINDOW_MS` = 1200000 ms (20 min) over every room of the process, and `load.slow` is true from
  `SLOW_LATE_TICKS` = 10 late ticks in that window. The product cannot measure lag as felt on school devices (the
  frame rate of the room and the scene's drop to paper are shown, not recorded), so that part is an observation by
  the adult and a survey question of #432.
- **Proposed threshold:** Passes when all three hold. (a) On every observed race with 30 desks: the `/health`
  reading taken within 5 min after the race ends shows `load.slow` false, `load.tick.p95Ms` at most 110 ms and
  `load.tick.late` under 10; sample: at least 3 pilot races with `Race.lobbySize` 30 (desks, humans and bots), and
  every pilot race of 20 desks or more. (b) In at least 90 % of those races the adult saw no screen frozen for 1 s
  or more; same sample. (c) At least 80 % of the student answers to the lag question are "never" or "once"; sample:
  every student who answers, at least 5. If the class never fills 30 desks, #432 records the largest race and
  reports target 2 as "not tested at 30 typists".
- **Measured by:** a `/health` reading, a log check, a query, an observation and a survey question.
  1. Within 5 min after each pilot race ends, run `node scripts/room-health.ts <race server URL>` (or open
     `/health`) and copy `slow`, `tick.p95Ms`, `tick.late` and `sockets` to the #432 sheet.
  2. During the race, the adult walks the room and ticks "screen frozen 1 s or more: yes / no" for the race.
  3. After the day, run query 2 below to list the day's pilot races with their desk count and end, and match each
     to its reading.
  4. Check the `uptime` workflow's history (`.github/workflows/uptime.yml`, job `room-health`): no red run during
     class hours; on a red run, follow `docs/ops/runbook.md` "Slow rooms" and search the race server's logs for
     `tick.late` and the `metrics` line (one a minute while a room runs, `METRICS_LOG_MS` = 60000 ms).
  5. Survey question (end of pilot, #432): "During races, how often did the screen freeze or jump? never / once /
     several times / every race".
- **Source:** `services/race-server/src/metrics.ts` (`load`, the `metrics` line, `METRICS_WINDOW_MS`,
  `SLOW_LATE_TICKS`), `services/race-server/src/rooms/tick.ts` (`TICK_MS`, `TICK_LATE_MS`), `scripts/room-health.ts`,
  `.github/workflows/uptime.yml`, `docs/ops/runbook.md` ("Slow rooms"), `prisma/schema/race.prisma`
  (`Race.lobbySize`, `Race.endReason`), `src/i18n/en.ts` (`race.sceneDrop`, the drop reasons the scene shows).
- **Who records it and when:** the adult in the room during and right after each race (steps 1 and 2); the owner
  after each pilot day (steps 3 and 4); #432 runs the survey on the last day.
- **Privacy:** `/health` holds numbers and one boolean, never an id, code or name (#422); the `tick.late` line
  carries an opaque lobby id only (ADR 0028). Query 2 outputs races, not people; the survey is anonymous and
  reported as shares.

```sql
-- Query 2: the pilot's races, their size, end and human desks without the host (one row per race, no id).
WITH races AS (
  SELECT r."startedAt", r."endedAt", r."lobbySize", r."endReason",
         count(rr.*) FILTER (WHERE NOT rr."isBot" AND rr."userId" IS DISTINCT FROM r."hostUserId") AS n
  FROM "Race" r
  LEFT JOIN "RaceResult" rr ON rr."raceId" = r."id"
  WHERE r."hostUserId" = :'host' AND r."startedAt" BETWEEN :'from' AND :'to'
  GROUP BY r."id", r."startedAt", r."endedAt", r."lobbySize", r."endReason"
)
SELECT "startedAt", "endedAt", "lobbySize", "endReason",
       CASE WHEN n < 5 THEN 'fewer than 5' ELSE n::text END AS humans
FROM races
ORDER BY "startedAt";
```

## 3. Results after every race

- **Definition:** Every student who typed in a race leaves it knowing their place, WPM, accuracy and one thing to
  improve. On the product side, the race ends counted (`ALL_FINISHED` or `TIMER`, not `VOID`) and every desk has
  its `RaceResult` row (place, WPM, accuracy); the Dawn report then always shows one tip, because the tip is chosen
  from a closed list whose last entry always applies (`src/features/results/view/tip.ts`). A race the race server
  loses mid-race (restart, Redis loss) saves nothing and is closed `VOID` by the `race.void` job
  `VOID_AFTER_MS` = 7200000 ms (2 h) after its start at the latest.
- **Proposed threshold:** Passes when all three hold. (a) At least 95 % of the pilot races started end
  `ALL_FINISHED` or `TIMER`; sample: every `Race` row the pilot host started in the pilot window, read at least
  2 h 10 min after the last one, at least 10 races. (b) 100 % of those counted races have one `RaceResult` row per
  desk (`lobbySize`). (c) In the exit ticket at least 80 % of students write their place, WPM, accuracy and tip and
  tick that each matches their screen; sample: one exit ticket per session, at least 5 students.
- **Measured by:** a query, a log check and an exit ticket.
  1. After each pilot day (at least 2 h 10 min after the last race), run query 3 below: the share of counted races
     and the number of counted races with a missing result row.
  2. Search the web service's logs for `error.report` lines with `source` `browser` or `web` during class hours
     (`docs/ops/runbook.md` "Errors"); note their count and `name` on the #432 sheet.
  3. Right after one race per session, each student fills the exit ticket: place, WPM, accuracy, the tip in their
     own words, and a tick "matches my screen".
  4. The adult counts the tickets with all four filled and ticked, and writes the share on the #432 sheet.
- **Source:** `prisma/schema/race.prisma` (`Race.endReason`, `Race.lobbySize`, `RaceResult` place, WPM, accuracy,
  status), `src/features/results/queries/counted-races.ts`, `src/features/results/jobs/void-stale-races.ts`,
  `src/features/results/view/tip.ts`, `src/server/error-report.ts`, `src/app/api/errors/route.ts`,
  `docs/ops/runbook.md` ("Errors").
- **Who records it and when:** the owner runs query 3 and the log search after each pilot day; the adult in the room
  runs the exit ticket once per session; #432 consolidates at the end.
- **Privacy:** query 3 outputs shares and counts of races, never a result row; an `error.report` line holds no name,
  code, path or token (ADR 0028); exit tickets stay anonymous and in the classroom, only the share is recorded.

```sql
-- Query 3: share of pilot races that ended counted, and counted races with a missing result row.
WITH races AS (
  SELECT r."id", r."lobbySize", r."endReason" IN ('ALL_FINISHED', 'TIMER') AS counted,
         (SELECT count(*) FROM "RaceResult" rr WHERE rr."raceId" = r."id") AS rows
  FROM "Race" r
  WHERE r."hostUserId" = :'host' AND r."startedAt" BETWEEN :'from' AND :'to'
)
SELECT count(*) AS races_started,
       CASE WHEN count(*) < 5 THEN 'fewer than 5'
            ELSE round(100.0 * count(*) FILTER (WHERE counted) / count(*), 1)::text END AS counted_pct,
       count(*) FILTER (WHERE counted AND rows < "lobbySize") AS counted_missing_rows
FROM races;
```

## 4. Visible progress after two weeks

- **Definition:** After 14 days of use, a student's Personnel file shows progress over time: the performance curve
  (`src/features/stats/components/performance-curve.tsx`) and the personal bests rise. On the product side: the
  share of pilot typists whose clean WPM (ADR 0016) over their last 5 counted results is above their first 5, and the
  daily rollup that feeds the weekly callouts ran. The product cannot measure "clearly shows progress" as a student
  reads it, so that part is a survey question of #432.
- **Proposed threshold:** Passes when all three hold. (a) At least 60 % of eligible typists have a mean clean WPM over
  their last 5 counted results at least 3 WPM above the mean over their first 5; sample: pilot typists with at least
  10 counted results in the 14 days, at least 5 of them (else reported "fewer than 5" and not judged). (b) At least
  70 % of the student answers to the progress question are "yes"; sample: every student who answers, at least 5.
  (c) 0 `FAILED` runs of `stats.rollup` in `JobRun` over the 14 days (sample: every run in the window).
- **Measured by:** two queries and a survey question.
  1. On day 15, run query 4 below: the eligible typists band and the share of them who improved by 3 WPM or more.
  2. Run query 5 below: the `stats.rollup` and `race.void` runs over the window, by status.
  3. Survey question (day 15, #432): "Open your Personnel file. Does it show that you got better since the first
     week? yes / no / I can't tell".
  4. Write the three results on the #432 sheet ((a) as pass or fail only while the class is under 30 typists, see
     [Privacy](#privacy)); on a `FAILED` run, read its `error` and the worker's logs (`docs/ops/runbook.md`
     "Errors") before judging (c).
- **Source:** `prisma/schema/race.prisma` (`RaceResult.cleanWpm`, `createdAt`), `prisma/schema/stats.prisma`
  (`PersonalBest`), `prisma/schema/jobs.prisma` (`JobRun`), `src/features/stats/queries/counted-where.ts`,
  `src/features/stats/jobs/rollup-char-stats.ts`, `src/features/stats/components/performance-curve.tsx`.
- **Who records it and when:** the owner runs queries 4 and 5 on day 15; #432 runs the survey the same day.
- **Privacy:** query 4 groups by typist inside the query to compare each one's first and last races, then outputs
  only a share and a band, never an id, a name or one typist's figure; under 5 eligible typists it outputs
  "fewer than 5" and no share. `JobRun` is non-personal.

```sql
-- Query 4: share of eligible pilot typists whose last 5 counted results beat their first 5 by 3 WPM or more.
WITH counted AS (
  SELECT rr."userId" AS typist, rr."cleanWpm" AS wpm,
         row_number() OVER (PARTITION BY rr."userId" ORDER BY rr."createdAt") AS n_first,
         row_number() OVER (PARTITION BY rr."userId" ORDER BY rr."createdAt" DESC) AS n_last
  FROM "RaceResult" rr
  JOIN "Race" r ON r."id" = rr."raceId"
  WHERE r."hostUserId" = :'host' AND r."startedAt" BETWEEN :'from' AND :'to'
    AND rr."userId" IS NOT NULL AND rr."userId" <> r."hostUserId"
    AND NOT rr."isBot" AND NOT rr."suspicious" AND rr."status" IN ('FINISHED', 'TIMED_OUT')
    AND r."endReason" IN ('ALL_FINISHED', 'TIMER')
),
per_typist AS (
  SELECT count(*) AS results,
         avg(wpm) FILTER (WHERE n_last <= 5) - avg(wpm) FILTER (WHERE n_first <= 5) AS gain
  FROM counted
  GROUP BY typist
  HAVING count(*) >= 10
)
SELECT CASE WHEN count(*) < 5 THEN 'fewer than 5' ELSE '5 or more' END AS eligible_typists,
       CASE WHEN count(*) < 5 THEN 'fewer than 5'
            ELSE round(100.0 * count(*) FILTER (WHERE gain >= 3) / count(*), 1)::text END AS improved_pct
FROM per_typist;
```

```sql
-- Query 5: background jobs over the pilot window, by job and status.
SELECT j."name" AS job, j."status", count(*) AS runs
FROM "JobRun" j
WHERE j."name" IN ('stats.rollup', 'race.void') AND j."startedAt" BETWEEN :'from' AND :'to'
GROUP BY j."name", j."status"
ORDER BY 1, 2;
```

## Privacy

The users are minors. Every metric here is an aggregate over races, rooms or the pilot class (a count, a share, a
median or percentile), never a row about one student.

- **Stored rows only.** The queries read `Race`, `RaceResult`, `Lobby` and `JobRun`, never raw keystrokes or the
  per-person daily key stats (ADR 0008). A typist's id appears only inside a query, to compare their own first and
  last races (query 4), and never in its output; no query outputs a user id, a name, a lobby code or one student's
  figure.
- **Small groups.** A share over fewer than 5 typists is reported as "fewer than 5", never as a number (queries 2,
  3 and 4 print the words themselves; the floor of 5 is this card's own rule, not ADR 0023's). ADR 0023 is not
  relaxed here: a statistic about other typists that the product shows still needs its 30-typist floor, its
  smoothing and no count, and its class scope stays out. These readings are not product statistics but the
  operator's read-only reads of the database (`docs/privacy/pia.md` risk 8): run and seen by the owner only, never
  shown in the product, to the students or to the class. A share about the pilot's typists (query 4) goes into #432,
  a public issue, only as the pass or fail of its threshold while the class is under 30 typists; the figure stays
  in the owner's private pilot notes.
- **Logs.** `/health` and the `metrics` line hold numbers and one boolean; `tick.late` holds an opaque lobby id;
  `error.report` lines hold no header, cookie, path, name, code or token (ADR 0028). They stay in Railway's logs for
  its retention only.
- **Surveys and observations.** Anonymous, on paper or a form without names; only shares leave the classroom.
- **Nothing new is collected.** Every reading uses data the product already records under
  `docs/privacy/inventory.md` ("Race results", "Job records", lobbies) and `docs/privacy/retention.md`; the pilot
  adds no field, log line or tracker. Results stay under their existing purpose ("results, history and stats").

## Not measured yet

Each gap is a proposed card with its area; nothing is built here. The gap that blocks a target the most is filed as
the one discovered card of #431 (PROTOCOL 8).

- **Report the race scene's frame-rate band and drop reason per race** (area:observability). Why: lag as felt on
  school laptops and Chromebooks is the main risk of target 2, but the room's frame rate and the scene's drop to
  paper (`race.sceneDrop`) are shown to the student and never recorded, so the pilot relies on one adult watching
  30 screens. Smallest change: at the end of a race the browser posts one line (frame-rate band, drop reason or
  none, screen) through a same-origin route built like `src/app/api/errors/route.ts`, logged with no id, and the
  runbook gains the log search that counts the bands. Filed as discovered card #1040.
- **Record the host's time from opening the site to `START`** (area:observability). Why: target 1 has no product
  reading; the site records no page view or visit time by design, so only the adult's stopwatch measures it.
  Smallest change: the lobby page sends the seconds since its navigation start with the host's start request and
  the web logs them as one number with no id; it still leaves out the sign-in pages.
- **Keep each race's late-tick count with the race** (area:race-server). Why: `/health` covers the last 20 min of
  every room of the process, and the `metrics` line lives only for Railway's log retention, so a reading not taken
  within minutes of a race is lost and cannot be tied to one race. Smallest change: the race server adds the room's
  late-tick count to the results it already posts to `/api/internal/*`, stored on `Race` (a protocol bump and one
  additive migration).
- **Count Dawn report views** (area:results). Why: nothing records that a student opened their results, so part
  (c) of target 3 relies on the exit ticket. Smallest change: one log line per Dawn report render with no id,
  counted by a log search; until then the exit ticket covers it.
