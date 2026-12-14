---
id: "0028"
title: Structured JSON logs with PII redaction from the in-repo loggers, errors reported as log lines in Railway, no SDK
status: accepted
category: architecture
scope: ["src/server/logger.ts", "services/race-server/src/logger.ts", "src/instrumentation.ts", "src/app/api/errors/**", "src/worker/main.ts", "services/race-server/src/main.ts"]
supersedes: []
rule: Server code logs only through its container's in-repo logger (web and worker `src/server/logger.ts`, race server `services/race-server/src/logger.ts`) as one JSON line with level, time, msg, service and release plus flat scalar fields, never a forbidden field of this ADR (names, secrets, codes, tokens, IP, user agent, typed text, bodies, query strings); an unhandled error is one `error` line whose `msg` is `error.report`, with a `source`, browser errors arrive through the same-origin `/api/errors` route, and no logging package, error SDK or external log or error service is added without a new ADR.
---

# 0028. Structured JSON logs with PII redaction, errors reported as log lines in Railway

## Context
Fifth Copy runs on Railway (ADR 0019): each service's stdout and stderr are its logs, searchable in Railway's Observability page and kept for the period of the Railway plan. Railway parses a line that is one JSON object and reads its `level` (docs: Observability > Logs > Structured logs). Most users are minors in Québec, so every log line is personal information under Law 25 unless it carries none (`docs/privacy/`).

State of `main` on 2026-12-14 (card #420):
- The web app has a logger, `src/server/logger.ts`: one JSON line per event (`level`, `time`, `msg`, flat scalar fields), values of secret-looking field names replaced with `[redacted]`, `debug` dropped outside development. `src/server/auth/auth-logger.ts` and the guest merge use it; other server modules still write `console.*` JSON by hand.
- The race server has no logger module: about ten files each define a local `log` helper over `console.log`, every line at `info`, no `time`, no redaction. It never imports `src/` (ADR 0005, 0006), so it cannot reuse the web module.
- No request id exists. `pino` is not a dependency of any workspace (ADR 0012, which named it, is superseded by ADR 0019). No error reporting SDK is installed.
- Railway alerting covers CPU, memory, disk and network egress monitors, plus deployment and crash notifications; it has no alert on log content.
- Owner instruction for sprint 2 (PROTOCOL 5a item 3): no new runtime dependency and no external service for this slice.

## Decision

### Library
**(a) Logging library: the in-repo loggers stay, `pino` is not adopted and no logging package is added.** The web app and the worker use `src/server/logger.ts`; the race server gets its own module `services/race-server/src/logger.ts` with the same interface, the same line format and the same redaction rule (written twice, once per container, because the race server never imports `src/`). The interface `debug|info|warn|error(msg, fields)` is the seam: a later ADR can change the sink or add a tool behind it without touching call sites. Code writes no `console.*` line outside these modules (and the browser reporter of #1009).

### Line format
One JSON object per line, written to stdout (`debug`, `info`) or stderr (`warn`, `error`). `debug` lines are written only in development.

| Field | Required | Value |
|---|---|---|
| `level` | yes | `debug`, `info`, `warn` or `error` |
| `time` | yes | ISO 8601 UTC with milliseconds (`new Date().toISOString()`) |
| `msg` | yes | a stable dotted event name, never free text built from input (`auth.signin.failed`, `race.persist.retry`, `error.report`) |
| `service` | yes | `web`, `worker` or `race-server` |
| `release` | yes | the deployed commit, Railway's `RAILWAY_GIT_COMMIT_SHA`, or `null` when unset (local, CI) |
| `requestId` | optional | correlation: the id of the request a line belongs to; propagated from web to race server on internal calls and back (card #1008) |
| `lobby` | optional | correlation: the lobby's opaque database id (never its room code) |
| `raceId` | optional | correlation: the race's opaque id |
| `desk` | optional | correlation: the desk number within a race |
| any other field | optional | a flat scalar (`string`, `number`, `boolean`, `null`); never an object, array, `Error` or buffer, so a body or a record cannot ride along by accident |

### Forbidden fields
No log line, from any container or from the browser route, ever carries:
- **Username and typist name**: they identify a student, often by real name; a log is not where the class list lives.
- **Password and password hash**: a secret, and the hash allows offline guessing.
- **Recovery code and reset code**: each is a password equivalent (ADR 0009, no email).
- **Avatar bytes or file key**: a picture of a minor, and the key addresses the file.
- **Session cookie and session token**: whoever holds one is signed in as the student.
- **Race token and spectator token**: each grants a seat or a view of a live race until it expires.
- **Room code**: it lets anyone join or watch a live lobby; logs are read by people who are not in it.
- **Internal HMAC secret, signature and nonce**: the secret signs internal calls; a signature and nonce help replay or forge them (ADR 0006).
- **OAuth tokens and provider account ids**: tokens act on the student's provider account; the provider account id links the student to an outside identity.
- **IP address**: personal information that locates a school or home; Railway's edge already records it (see Retention), the apps never copy it.
- **User agent**: with the time and school it singles out a device.
- **Typed text and keystrokes**: the content and the timing rhythm of a minor's typing; kept only in `RaceKeystrokes` for 30 days (ADR 0008).
- **Request bodies and query strings**: they carry any of the above (form input, tokens in URLs) and are never filtered field by field.

Each logger also replaces with `[redacted]` the value of any field whose name matches these (the current stems `pass|secret|token|cookie|authorization|hash|credential|email` plus `username`, `typistName`, `recoveryCode`, `resetCode`, `roomCode`, `fileKey`, `ip`, `userAgent`, `body`, `query`, `text`, `keystrokes`, `signature`, `nonce`), as a safety net; the rule is that callers never pass them. The exact pattern lives in each logger and its test (#1006, #1007).

**Allowed:** opaque ids (`userId`, `lobby`, `raceId`, `desk`, `requestId`), counts, durations, sizes, status codes, route patterns (`/lobby/[code]`, `/watch/[token]`, never the filled path), job names, error name, error message cut to at most 300 characters and stack cut to at most 2000 characters. A message or stack that may hold input (a zod error, a SQL error) is logged by its name and code only.

### Error reporting
**(b) Error reporting: no SDK and no external service; an unhandled error is one `error` line with `msg: "error.report"` and a `source` (`web`, `worker`, `race-server` or `browser`); browser errors reach the logs through a same-origin route.**
- Fields of an `error.report` line: the required fields, `source`, `name`, `message` (at most 300), `stack` (at most 2000), and when known `route` (pattern), `requestId`, `lobby`, `raceId`, `digest` (Next.js error digest).
- `web`: Next.js `onRequestError` in `src/instrumentation.ts` (card #421). `worker`: `uncaughtException` and `unhandledRejection` in `src/worker/main.ts` (#421). `race-server`: the same handlers in `services/race-server/src/main.ts` (#421); a crash still exits so Railway restarts it.
- `browser`: a same-origin `POST /api/errors` (`src/app/api/errors/**`, card #1009) takes a zod-checked body of at most 4 KB (`name`, `message`, `stack`, `path`, `release`), rate-limited by the shared limiter (ADR 0020) and answers `204` without a body. The route writes one `error.report` line with `source: "browser"` and keeps only the first path segment (`/lobby`, `/watch`, `/invite`: a full path can hold a room code, a spectator token or an invite token). It never logs a cookie, IP address, user agent or user id, and it does not read the session.

### Alerting
**(c) Alerting: Railway crash and deployment notifications, Railway monitors (CPU, memory, disk, network egress) and the `uptime` workflow (`.github/workflows/uptime.yml`, which probes `/api/health` and `/health` every 15 minutes) are the alerts; nothing alerts on log content.** `error.report` lines are read by searching the Railway logs for `error.report` (Railway renames `msg` to `message` when it normalizes a line). A threshold alert on a number (#422, #1010) goes through `/health` and the `uptime` workflow.

### Retention
**(d) Retention: logs live only in Railway, for the period Railway keeps them on the project's plan, at most 30 days, which is the "Request logs" period (30 days) of `docs/privacy/retention.md`.** Source: Railway docs, Observability > Logs > Log retention (read 2026-12-14): Free 3 days, Trial and Hobby 7 days, Pro 30 days, Enterprise up to 90 days. The project stays on a plan whose log retention is 30 days or less; moving to a plan with a longer period changes `retention.md` in the same PR or is refused. No log drain, forwarder or export copies logs out of Railway. Two limits, recorded in the PIA: Railway's edge records its own HTTP logs for each public service (source IP, user agent, host and path, docs: RailQL data sources, `http`), outside the apps' redaction and under the same retention; and the docs say an upgrade "restores logs that were previously outside of the retention period", so the end of the period is when logs stop being shown, not a proven deletion.

## Consequences
- One line shape in three services: a Railway search by `requestId`, `raceId` or `error.report` works across web, worker and race server.
- No vendor, no SDK, no new recipient of minors' data, no new secret. The cost: no grouping of errors, no release tracking UI, no alert on an error spike; someone has to look.
- The race server gains a logger module that repeats the web's rule; a test in each container (#1006, #1007) pins the forbidden names, so the two copies cannot drift silently.
- Code cards built on this ADR: #1006 (web and worker), #1007 (race server), #1008 (request ids), #421 (server errors), #1009 (browser errors), #422 (room metrics in logs).
- Debugging is harder: no body, path or name in any line. A bug needs the opaque ids and a reproduction.

## Amendments
- 2026-12-14, #1009: the browser route's body is `kind`, `name`, `message`, `stack` and `screen` (the first path segment, `^/[a-z0-9-]{0,32}$`); it carries no `path` or `release`, the logger stamps the release. The route reads no Auth.js session and no user record: it reads the signed guest cookie only inside `requestSubject()` (ADR 0020) to pick its per-client rate-limit bucket (`error-report`, 10 per 60 s; then `error-report-ip`, 120 per 60 s per client IP, and `error-report-all`, 600 per 60 s app-wide, all through the shared limiter and failing open), and neither the cookie nor the guest id reaches a log line. The rest of this ADR is unchanged.
- 2026-12-14, #421: the route pattern field of a server `error.report` line is `routePath` (the name Next's `onRequestError` context uses, as the card's Contract spells it), not `route`; it adds `routeType`. An error named `ZodError` or `Prisma*Error` keeps its name and stack frames, and its message becomes `[omitted: may hold input]`, applying "logged by its name and code only" to unhandled errors. The rest of this ADR is unchanged.

## Alternatives considered
- **`pino`** (the choice of superseded ADR 0012): fast, with built-in redaction paths and child loggers. Not chosen: a new runtime dependency (5a item 3) to replace about forty lines that already produce the same JSON line, and its redaction by path does not stop a nested body the flat-scalar rule already forbids.
- **A hosted error tracker** (Sentry or similar, through its SDK): grouping, alerts and release tracking. Not chosen: a new runtime dependency, and a new recipient of minors' data (stack traces, URLs, browser details) outside Québec that the PIA and the parent letter would have to name.
- **A log forwarder or OpenTelemetry export to a third-party store** (Vector, Fluent Bit, an OTel collector): longer retention and alerts on content. Not chosen: an extra service to run, a new recipient of the logs, and a retention beyond 30 days.
- **Keep `console.*` calls without a module:** no levels, no redaction, no shared fields; this is the race server's current state and the reason for #1007.
