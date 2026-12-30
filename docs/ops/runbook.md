# Operations runbook

Short procedures for the operator of the Railway project (ADR 0019). Never paste a connection URL, password or
Railway credential into this file, an issue or a commit: the commands below read them from the environment.

One-time procedures: [region move from `sfo` to `us-east`](region-move.md) (#781).

## Import texts

The race text corpus lives in the `Text` table (`prisma/schema/texts.prisma`, #346). `startRace` reads it through
`loadCorpusProvider` and falls back to the committed content files while a language has fewer than 20 rows, so a
fresh database needs no import and a deploy needs no data step. Import when you add or edit content files
(`src/features/texts/corpus/content/{fr,en}/*.json`, format and licence rules in `docs/texts/teacher-texts.md`
and `docs/texts/sources.md`).

`scripts/import-texts.ts` checks every file through the content schema first: a file without `source` or
`licence`, or with a passage that is not typeable, stops the run (exit 1, the file is named, nothing is written).
Each passage is upserted by the sha256 of its content, so running it twice adds nothing. Running servers see new
rows within 5 minutes (provider cache).

Local (the card worktree or the main checkout, local Postgres from `npm run db:up`):
```
set -a; . ./.env; set +a
npx tsx scripts/import-texts.ts --validate   # files only, no database
scripts/db-guard.sh && npx tsx scripts/import-texts.ts
npx prisma db seed                           # the seed runs the same import
```
`--dir <folder>` imports another folder laid out as `<folder>/{fr,en}/*.json` (for example a reviewed teacher
submission) instead of the committed corpus.

Railway (production), from a shell logged in with `railway login` and linked to the project with `railway link`:
```
railway ssh --service web
# inside the web container (DATABASE_URL is the service's own variable):
DB_GUARD_ALLOWED_HOSTS=postgres.railway.internal npx tsx scripts/import-texts.ts --validate
DB_GUARD_ALLOWED_HOSTS=postgres.railway.internal npx tsx scripts/import-texts.ts
```
The import runs `scripts/db-guard.sh`, which refuses any host that is not local unless it is named in
`DB_GUARD_ALLOWED_HOSTS` for that one command; name only the Railway Postgres private host shown in the service's
variables. `railway run --service web <command>` from a local checkout works the same way when the variables it
injects point at a host your machine can reach (the public proxy host instead of the private one). The container
imports the files of the deployed commit: merge new content files first, then import.

## Stale deploy

The `deploy-check` workflow (`.github/workflows/deploy-check.yml`, #718) runs after every push to `main`. It reads the
public web `/api/health` and race-server `/health` every 30 s for up to 20 min and compares each service's `commit`
and `protocol` with `main` (`scripts/deploy-check.ts`). It needs the repository variables `WEB_PUBLIC_URL` and
`RACE_SERVER_PUBLIC_URL` (public URLs, not secrets: `gh variable set WEB_PUBLIC_URL --body <web URL>`).

**Read the red check.** Open the failed `deploy-check` run; the job summary lists one line per failing service:

- `STALE <service> deployed=<sha> expected=<sha>`: the service still runs `deployed`, older than the newest `main`
  commit that touches its watch paths (`expected`, ADR 0019). Usually a failed Railway build or a skipped deploy.
  `deployed=null` means the health endpoint did not answer or Railway gave no commit.
- `PROTOCOL <service> deployed=<n> main=<n>`: the service speaks another `PROTOCOL_VERSION` than `main`; web and
  race-server then reject each other's handshake (ADR 0006).

A service whose watch paths did not change keeps its older commit and stays green: Railway skipped it on purpose.
A missing repository variable fails the run with a line naming it.

**Redeploy by hand** (CI holds no Railway token and never redeploys):

1. Railway dashboard: project, the named service (`web` or `race-server`), Deployments. If the latest deployment
   failed, read its build log first and fix the cause on `main`.
2. Redeploy the deployment built from the newest `main` commit (its menu, Redeploy), or from a shell already
   logged in to Railway: `railway redeploy --service <web|race-server>`.
3. Wait until Railway marks the deployment Active and its healthcheck passes.

**Confirm.** Actions, `deploy-check`, Run workflow on `main` (`workflow_dispatch`, or
`gh workflow run deploy-check.yml --ref main`). The run goes green with an `OK` line.

## Site down

The `uptime` workflow (`.github/workflows/uptime.yml`, #423) runs every 15 min. It runs `scripts/deploy-smoke.sh`
against the public web URL (`/api/health`, `/`, a 404 probe) and, through `RACE_SMOKE_URL`, the race server's
`/health`. A failed run is retried 3 times, 20 s apart, before it goes red. It reads the same repository variables as
`deploy-check` (`WEB_PUBLIC_URL`, `RACE_SERVER_PUBLIC_URL`); a missing one fails the run with a line naming it.

**Alert.** GitHub emails the owner about a failed scheduled run when the account's notification settings have
Actions, "Send notifications for failed workflows only" on (Settings, Notifications, System, Actions). Scheduled
runs notify the user who last edited the cron line in `uptime.yml`, so keep that the owner.

**Read the red run.** Open the failed `uptime` run; the job summary shows the last attempt, one line per probe:

- `FAIL health: GET /api/health -> 000`: the web service does not answer at all.
- `FAIL health: GET /api/health -> 503`: web runs but cannot reach Postgres (its body reads `"db":"down"`).
- `FAIL home` / `FAIL not-found` with a healthy `/api/health`: web answers but renders errors; read the web logs.
- `FAIL race-health: GET /health -> 503`: the race server is draining (#704). That is expected for a minute during a
  deploy; a red run means it stayed draining across all 3 attempts, so the new deployment never became healthy.
- `FAIL race-health: GET /health -> 000`: the race server is down.

**Restart or redeploy by hand** (CI holds no Railway token and never restarts anything):

1. Railway dashboard: project, the named service (`web` or `race-server`), Deployments. Read the latest deployment's
   logs first; if the build or the healthcheck failed, fix the cause on `main`.
2. A crashed or hung service: its menu, Restart. A bad deployment: Redeploy the last good one (its menu, Redeploy), or
   from a shell already logged in to Railway: `railway redeploy --service <web|race-server>`.
3. Postgres down (web `/api/health` 503): restart the Postgres service, then web.
4. Wait until Railway marks the deployment Active and its healthcheck passes.

**Confirm.** Actions, `uptime`, Run workflow on `main` (`workflow_dispatch`, or
`gh workflow run uptime.yml --ref main`). The run goes green with an `OK` line.

## Slow rooms

The `room-health` job of the `uptime` workflow (`.github/workflows/uptime.yml`, #1010) runs on the same 15 min schedule
and reads the race server's public `/health` with `scripts/room-health.ts`. It goes red when `load.slow` is true: 10 or
more ticks came over 150 ms after the previous one (budget 100 ms, 10 Hz) within the last 20 min (#422, `metrics.ts`),
a window longer than the schedule. Red `uptime` = site down (section above); red `room-health` = slow rooms. The
alert is the same GitHub failed-workflow email.

**Read the red run.** Job `room-health`, summary: a verdict line, then one line per number.
- `FAIL load.slow is true`: `tick.late` = late ticks in the window; `tick.p95Ms` / `tick.maxMs` = interval between two
  ticks of a room (100 is on budget); `redis.p95Ms` / `redis.maxMs` = desks flush to Redis; `rooms`, `sockets`,
  `spectators` = load on the process.
- `FAIL not a race-server health body` or `unreachable`: the load could not be read. `uptime` red too: "Site down";
  otherwise check the `RACE_SERVER_PUBLIC_URL` variable. `PASS ... notice: no load`: redeploy ("Stale deploy").

**Find the lines in the logs.** Railway, `race-server`, Logs (Railway shows `msg` as `message`): search `tick.late`
(one `warn` per room at most every 10 s, `lobby`, `intervalMs`) and `metrics` (one `info` a minute while a room runs:
`rooms`, `running`, `sockets`, `tickP95Ms`, `tickLate`, `workP95Ms`, `redisP95Ms`, `slow`).

**What to check.** (1) `race-server` CPU and memory (service, Metrics): CPU near one full vCPU = the single-threaded
tick loop is saturated, memory near the limit = an out-of-memory restart is coming. (2) Redis latency: `redis.p95Ms`
and `redisP95Ms` (a few ms is normal), the Redis service's CPU and memory. (3) Number of rooms: `rooms`, `running`,
`sockets` against the classes running then; far more than usual is a load spike, not a bug.

**What to do.** Never restart or redeploy the race server during a race: every live race drops. Outside class time:
restart `race-server` (service menu, Restart) for a leak or a stuck process, or scale it up (vCPU, memory) for real
load. `load.slow` clears 20 min after the last late tick; confirm with `gh workflow run uptime.yml --ref main`.

### Railway monitors

Railway monitors cover resource pressure, not `load.slow` or a log line (ADR 0028). The owner creates each one in the
Railway dashboard (Observability, a monitor on a service metric); CI and this repo create none. Railway emails a
monitor's alert, and an in-app notification, to the project members. Threshold = share of the service's limit:

| Monitor | Threshold | Why |
|---|---|---|
| `race-server` CPU | above 70% of one vCPU for 5 min | the tick loop is single-threaded: past this, ticks come late |
| `race-server` memory | above 80% of its limit | an out-of-memory restart drops every live race |
| `web` CPU | above 80% of its limit for 5 min | pages and Server Actions slow down for every class |
| `web` memory | above 80% of its limit | an out-of-memory restart fails requests, race results included |
| Postgres disk | above 80% of its volume | a full disk stops every write, race results included |

On a monitor email, read that service's logs, then "What to do" above (never restart during a race). A new monitor
gets a row here.

## Errors

Each service writes an unhandled error as one JSON line on stderr: `level: "error"`, `msg: "error.report"`, a
`source`, the `release` (the deployed commit, `RAILWAY_GIT_COMMIT_SHA`), `name`, `message` (at most 300 characters)
and `stack` (at most 2000) (ADR 0028, #421, #1009). There is no error service: the lines live only in Railway's logs,
for the plan's log retention (at most 30 days). A line never holds a header, cookie, query string, concrete path,
name, code or token; a bug needs the opaque ids and a reproduction. A `ZodError` or `Prisma*Error` keeps its name and stack frames only
(`message: "[omitted: may hold input]"`): its message would list the input.

| `source` | Service | What it means |
| --- | --- | --- |
| `web` | `web` | The Next server caught an error in a render, a route handler, a server action or the proxy (`src/instrumentation.ts`). The line adds `routePath` (the route pattern, e.g. `/lobby/[code]/page`), `routeType` (`render`, `route`, `action`, `proxy`) and Next's `digest`, which the error page shows the user. The request was answered with an error; the process keeps running. `notFound()` and `redirect()` are not reported. |
| `worker` | `worker` | An uncaught exception or unhandled rejection outside a job (`src/worker/crash.ts`). The process exits 1 and Railway restarts it. A failing job is not one: it is a `worker: job failed` line and a `FAILED` row in `JobRun`. |
| `race-server` | `race-server` | An uncaught exception or unhandled rejection (`services/race-server/src/crash.ts`). The process exits 1, Railway restarts it, and the restart voids the races it was running (ADR 0008). |
| `browser` | `web` | A player's browser sent an error through `POST /api/errors` (#1009); it carries `kind` and `screen` (first path segment) instead of a route. |

**Filter in Railway** (dashboard: project, the service, Observability or the deployment's Logs):

- All reports of one service: open that service's logs and search `@level:error "error.report"`.
- One source: `@source:race-server` (or `web`, `worker`, `browser`); only `error.report` lines carry `source`, so this
  also works if Railway shows the error's own `message` as the line's message.
- One release: add `@release:<commit sha>` (the full sha of the deployment, shown on the Deployments tab), e.g.
  `@source:web @release:0123abc...` to see whether a deploy brought a new error.
- Same error across lines: compare `name` and the first line of `stack`; for `web`, `digest` matches the code the
  user saw on the error page.
- Several services at once: the project's Observability page (Logs) searches every service with the same filters.

**Crash notifications (owner, by hand).** Railway can email when a deployment crashes. The owner switches it on in the
Railway dashboard (account or workspace settings, Notifications, deployment crashed); CI holds no Railway token and
cannot set it. A `worker` or `race-server` report is followed by such a crash and an automatic restart; a `web`
report is not a crash.
