# Privacy impact assessment

Law 25 s. 3.3 asks for a privacy impact assessment (PIA) of any project that involves personal information. This is
the PIA of Fifth Copy, a typing race game for students aged 12 to 17. Card #71 (epic #29), replacing #74.
Requirements: R1, R152, R164, R165, R205. Index: [README](README.md).

The project wrote this assessment itself. It describes how the system is designed and where the project sees risk; it
does not say the project is compliant, and it is not legal advice. The open points for a qualified person are in
[Needs qualified review](#needs-qualified-review).

## Scope

- **In scope:** the Fifth Copy web app, race server, worker, their databases, logs and backups, the avatar files, the
  GitHub and Discord sign-in, and the deployment pipeline, as designed in `docs/architecture/ARCHITECTURE.md` and
  ADRs 0006 to 0014, ADR 0019 (hosting on Railway) and ADR 0028 (logs). Users: students (12 to 17) and teachers who host races, in class and at home.
- **Out of scope:** the school's own systems and the channel the school uses to send the parent letter
  ([consent.md](consent.md)); the student's device and browser; GitHub's and Discord's own processing of their users.
- **What is collected:** [inventory.md](inventory.md). **How long:** [retention.md](retention.md). **Consent
  position:** [consent.md](consent.md). **Person in charge:** [responsible.md](responsible.md).

## Data flows

```mermaid
flowchart LR
  student["Student browser<br/>(guest cookie, session cookie)"]
  teacher["Teacher browser<br/>(hosts lobbies)"]
  subgraph rw["Railway project, environment production, region sfo (US West) (ADR 0019)"]
    edge["Railway edge<br/>TLS, *.up.railway.app domains, HTTP logs"]
    web["web (Next.js)<br/>accounts, lobbies, results, stats"]
    race["race-server<br/>live races"]
    worker["worker<br/>rollups, purges"]
    pg[("Postgres<br/>system of record")]
    redis[("Redis<br/>live rooms, invites, limits (TTL)")]
    vol[("avatars volume<br/>private files")]
    logs[("Railway logs<br/>JSON lines, PII redacted")]
    bk[("Volume backups<br/>daily, kept 6 days")]
  end
  gh["GitHub<br/>(OAuth, avatar CDN, source repo)"]
  dc["Discord<br/>(OAuth, avatar CDN)"]
  gg["Google<br/>(OAuth, avatar CDN)"]

  student -->|HTTPS pages| edge
  student -->|keystrokes over WSS| edge
  teacher -->|HTTPS| edge
  edge --> web
  edge --> race
  edge --> logs
  web --> pg
  web --> vol
  web -->|HMAC, private network| race
  race -->|HMAC: results, keystrokes| web
  race --> redis
  web --> redis
  worker --> pg
  web --> logs
  race --> logs
  worker --> logs
  pg -->|daily volume backup| bk
  vol -->|daily volume backup| bk
  student -.->|sign-in redirect| gh
  student -.->|sign-in redirect| dc
  student -.->|sign-in redirect| gg
  web -->|token exchange: id, login, picture| gh
  web -->|token exchange: id, login, picture| dc
  web -->|token exchange: id, first name, picture| gg
  gh -->|push to main: Railway builds and deploys| rw
```

| Flow | From -> to | Personal information | Protection | Source |
|---|---|---|---|---|
| Pages and actions | Browser -> Railway edge -> web | Cookies (guest id or session), form input (username, password, settings), IP address | HTTPS on the web's Railway domain (TLS by Railway, no reverse proxy of ours), httpOnly SameSite cookies, input validated with zod | ADR 0009, ADR 0019, ARCHITECTURE 10 |
| Live race | Browser -> Railway edge -> race-server | Race token, keystrokes and timings, typist name, desk | HTTPS/WSS straight to the race-server's Railway domain (CORS limited to the web origin), 5-minute signed race tokens, rate limits | ADR 0006, ADR 0009, ADR 0019 |
| Race results | race-server -> web | Results and compressed keystrokes per player | Railway private network (`*.railway.internal`), HMAC with timestamp and nonce, idempotency keys | ADR 0008, ADR 0019 |
| Typist census | Postgres -> web -> browser | None about others: speed and accuracy of every typist with 3 or more counted races are reduced on the server to smoothed shapes and the viewer's own percentile | Aggregates only, nothing under 30 typists, Gaussian smoothing, no count, id or other typist's figure in a response (typist census, ADR 0023) | ADR 0008, ADR 0023, #966 |
| Storage | web, worker -> Postgres | Every row of the [inventory](inventory.md) | Only the web app and worker write; Railway private network, Postgres in region `sfo` | ADR 0002, ADR 0008, ADR 0011, ADR 0019 |
| Live state | race-server -> Redis | Room members, progress, invites, rate-limit counters | Railway private network, every key has a TTL | ADR 0008, ADR 0019 |
| Avatar files | web -> avatar volume | Uploaded or imported pictures | Re-encoded, metadata stripped, served only to the owner, live room mates and race mates for 24 h after the race ends, then kept in each viewer's browser cache (and seen by the operator when held or reported, to check it) | ADR 0014, ADR 0022 |
| Logs | web, worker, race-server -> Railway logs; browser error reports -> web (`/api/errors`) -> Railway logs; Railway edge -> its HTTP logs | App lines: opaque ids, counts, error name, message and stack (cut); edge HTTP logs: IP addresses, user agents, request paths | No personal or secret field in app lines, browser reports keep only the first path segment, no SDK or external service; kept for the Railway plan's log retention, at most 30 days | ADR 0019, ADR 0028 |
| Backups | Postgres volume, avatars volume -> Railway volume backups | A full copy of the database and pictures | Daily schedule, each copy kept 6 days (inside the 14-day window), no weekly, monthly, locked or point-in-time copy; same project, environment and region (`sfo`) as the data; AES-256 at rest under Railway-held keys | ADR 0019, #705, #81, [backup-retention.md](backup-retention.md) |
| GitHub sign-in | Browser <-> GitHub, web <-> GitHub | Provider id, login, profile picture URL; no email requested or stored | OAuth, picture fetched only from the provider's CDN | ADR 0009, #49, #539 |
| Discord sign-in | Browser <-> Discord, web <-> Discord | Same as GitHub | Same as GitHub | ADR 0009, #49, #539 |
| Google sign-in | Browser <-> Google, web <-> Google | Provider id (`sub`), first name (seeds the typist name), profile picture URL; scopes `openid profile`, no email requested or stored; full name dropped | Same as GitHub; picture fetched only from `lh3.googleusercontent.com` | ADR 0009, #828 |
| Deployment | GitHub repo -> Railway builds | No user data; source code only, web runs `prisma migrate deploy` before it starts | Railway builds from `main` on push; secrets only in Railway variables, never in the repo, images or logs; the `deploy-check` workflow holds no Railway token | ADR 0019, #718 |

No analytics, advertising or tracking service receives anything. Fonts are bundled with the app at build time, so
pages make no request to a font service.

## Transfer outside Québec (s. 17)

Law 25 s. 17 asks for an assessment before personal information is kept or used outside Québec. Fifth Copy runs
entirely on Railway (ADR 0019), so every place where it keeps data is outside Québec and outside Canada.

- **Where.** Railway project, environment `production`, region `sfo` (US West, United States) for web, race-server,
  worker, Postgres, Redis, the `avatars` volume and the volume backups (ADR 0019,
  [backup-retention.md](backup-retention.md)); the services' logs are kept by Railway (ADR 0028). Nothing is copied
  to a second provider.
- **What.** The [inventory](inventory.md): generated or chosen typist names, optional avatars, race results,
  keystroke timings (30 days), stats. No email, full name, school or contact detail is asked for; sign-in reads the
  provider id, the picture and the login (GitHub, Discord) or first name (Google, which only seeds the typist name)
  (ADR 0009, #828). Most users are minors, which raises the sensitivity of the rest.
- **Why there.** Nobody on the team wants to run a server, and the free Oracle Cloud server in Montréal could not be
  created; the owner chose Railway on 2026-10-20 (ADR 0019).
- **Protection.** HTTPS/WSS on the Railway domains, Railway private network between services, HMAC on the internal
  API, data minimised and redacted from logs (ADR 0028), backups AES-256 at rest kept 6 days, one operator with access
  ([moderation.md](moderation.md)). The owner's decision of 2026-11-03 names Railway's data processing terms as the
  written agreement; no copy or record of them is kept in the repo, so their content is unverified here.
- **Legal framework.** Data held in the United States falls under United States law; how that weighs for this data
  is part of the qualified review ([item 3](#needs-qualified-review)).

**Outcome (owner decision, 2026-11-03).** The transfer is accepted for this data: it is minimal and pseudonymous, and
it is protected in transit and at rest. The services move from `sfo` to `us-east`, chosen for latency from Québec
(#781, a separate card; until it lands, the region is `sfo`). The PIA names `us-east` once the move is done. A
qualified person still reviews this assessment before the classroom pilot ([item 3](#needs-qualified-review)).

## Risks

Likelihood and impact: low, medium, high. Impact is judged for a minor: embarrassment, bullying, loss of control over
a picture, or exposure of who they are.

| # | Risk | Likelihood | Impact | Mitigation | Card or ADR |
|---|---|---|---|---|---|
| 1 | Re-identification of guests: classmates know who sits at which desk, so a "random" typist name and its results point to a known student | High (in class) | Low | Generated names, no real names or contact details asked, guests deleted after the retention period; whether results appear on a public leaderboard is still open (#445) | ADR 0009, #86 |
| 2 | Avatar misuse: a picture of another student, sexual or violent content, or a picture showing a school or address | Medium | High | Pictures re-encoded, held hidden while checked, refused or reviewed; teacher removal; moderation procedure | ADR 0014, card #64 (avatar check), [moderation.md](moderation.md) |
| 3 | Avatar copying: room or race mates screenshot a student's picture | Medium | Medium | Pictures optional, visible only to the owner, live room mates and race mates for 24 h after the race ends (ADR 0022; a served copy stays in the viewer's browser cache, ADR 0014) and, when held for review or reported, to the operator only to check them against the rules; own face discouraged in the conduct rules | ADR 0014, #91 |
| 4 | Hidden data in pictures (location, camera, date in the file) | Medium | Medium | Every picture is re-encoded and its metadata stripped before storage | ADR 0014 |
| 5 | OAuth data: the provider sends more than needed, or a student under 13 signs in with GitHub, Discord or Google | Medium | Medium | Only id, login and picture kept, no email scope; under-13 notice on the buttons; picture goes through the same check | ADR 0009, #49, #539 |
| 6 | Hosting location: every service, the database, the avatar files and the backups are on Railway in region `sfo` (US West), the logs with Railway, outside Québec and outside Canada (s. 17) | Medium | Medium | s. 17 assessment in [Transfer outside Québec](#transfer-outside-québec-s-17): minimal, pseudonymous data, encrypted in transit and at rest, one provider, one region. Owner decision 2026-11-03: stay on Railway in the United States and move to region `us-east` (#781, not done; until then the region is `sfo`) | ADR 0019, #445, #781 |
| 7 | Backups keep a deleted student's data, or a backup leaks | Low | High | Railway volume backups kept 6 days, inside the 14-day window; no weekly, monthly, locked or point-in-time copy; AES-256 at rest; a restore is followed by re-running every deletion made after the backup ([backup-retention.md](backup-retention.md)). Residual: copies sit with the same provider and region as the data | ADR 0019, #705, #81 |
| 8 | Insider access: the operator is a student who may know the users and can read the database | Medium | Medium | Operator scripts run `scripts/db-guard.sh` and print ids only; moderation log has no names; conflicts declared to the teacher; no other person has access | [moderation.md](moderation.md), #81, #528 |
| 9 | Keystroke timings can identify a person (typing rhythm) and show learning difficulties | Low | Medium | Raw keystrokes purged after 30 days; stats keep only daily per-key totals | ADR 0008, #315, #314 |
| 10 | Logs keep IP addresses and personal fields | Medium | Low | App lines never carry names, codes, tokens, IP addresses, user agents, typed text, bodies or query strings, and redact those field names; Railway keeps logs at most 30 days. Residual: Railway's edge HTTP logs hold IP addresses and paths outside the apps' control, and Railway may restore logs past the window on a plan upgrade, so their deletion is not proven | ADR 0019, ADR 0028, #1006, #1007 |
| 11 | Account takeover by password guessing, or a stolen session | Medium | Medium | Argon2id hashes, throttling, shared rate limiter, httpOnly cookies, session revocation by token version | ADR 0009, #87, #207 |
| 12 | Wrong person asks for deletion through a teacher (no email to prove identity) | Low | Medium | Assisted deletion only through the teacher or school, who confirms the student in class | #81, [responsible.md](responsible.md) |
| 13 | Offensive or identifying username (full real name, insult about a classmate) | Medium | Medium | Profanity filter, conduct rules, rename script, teacher removal | #528, [moderation.md](moderation.md) |
| 14 | Students under 14 use the app outside class, where no school mandate applies and no consent is collected | High | Low | Guest by default, no contact data, avatars only for room and race mates (ADR 0022), inactive guests deleted | [consent.md](consent.md), #86 |
| 15 | Username accounts have no inactivity limit and are kept until deleted | Medium | Low | Self-service deletion in settings, assisted deletion through the teacher | #81 |
| 16 | Live data left in Redis after a race or a crash | Low | Low | Every Redis key has a TTL; nothing durable lives only in Redis | ADR 0008, #204 |
| 17 | A forged or replayed request reads or writes another student's race | Low | Medium | Signed race tokens, HMAC internal API with nonce, authorization inside every action | ADR 0006, ADR 0009, ARCHITECTURE 10 |
| 18 | Cross-site scripting or request forgery leaks a student's data | Low | Medium | Strict CSP, no raw HTML rendering, server action origin checks, SameSite cookies | ARCHITECTURE 10, #87 |
| 19 | The deployment pipeline (the GitHub repo and Railway's build from `main`) is compromised and ships code that reads the data | Low | High | Builds hold no user data; secrets only in Railway variables, generated and never printed or committed; no Railway token in GitHub; Railway builds only `main`, which changes through pull requests merged by `scripts/merge.sh` once CI is green. Residual: `main` has no GitHub branch protection, so a direct push by the owner's account also deploys | ADR 0019, #718 |
| 20 | Population statistics single out a student (a class is a small population; the fastest or slowest typist is guessable) | Medium | Low | Typist census only (ADR 0023): aggregates computed on the server, nothing under 30 typists with 3 or more counted races, every typist smoothed so no bar is one person, no head count, id or other typist's figure leaves the server | ADR 0023, #966 |

## Residual risk

After the mitigations above, the project accepts these risks and reviews them at each review date:

- **Risk 14, under-14 use outside class without consent.** Accepted with the 2026-10-04 decision in
  [consent.md](consent.md). The data collected is minimal, but no adult has agreed to it.
- **Risk 1, re-identification in class.** Accepted: classmates will always know who is at which desk. Results are
  typing scores, not sensitive information, and guests can be deleted at any time.
- **Risk 8, insider access.** One person operates everything. Accepted until the project has a second person or an
  organisation behind it; the conflict rule in [moderation.md](moderation.md) is the safeguard.
- **Risk 6, hosting location.** Accepted by the owner on 2026-11-03 with the s. 17 assessment above: the data stays on
  Railway in the United States, and the region moves from `sfo` to `us-east` (#781). Whether the assessment and the
  provider's terms are enough stays open for qualified review (item 3).
- **Risk 15, accounts kept until deleted.** Accepted for now; an inactivity limit for accounts is a question for the
  review.

Every other risk is rated low after mitigation, provided the named cards are delivered before the classroom pilot
(#432). A card that is not delivered keeps its risk open.

## Review date

This PIA is reviewed with the rest of the privacy file, on the cadence and with the last-review date kept in the
[README](README.md), and also whenever a card adds a new kind of personal information, a new third party or a new
place where data is stored. Each review updates the risk table and this section in the same PR.

## Needs qualified review

Open items for a qualified person (a lawyer, the school's or the cégep's privacy officer, or both) before the classroom
pilot (#432):

1. **Method.** Whether this PIA covers what s. 3.3 expects for a project of this size, and whether the Commission
   d'accès à l'information's guidance asks for more.
2. **Consent and mandate.** The items listed in [consent.md](consent.md#needs-qualified-review), in particular use by
   students under 14 outside class (risk 14).
3. **Transfer outside Québec (s. 17).** Whether the [assessment](#transfer-outside-québec-s-17) is enough, and
   whether Railway's terms are the written agreement s. 17 expects.
4. **Keystroke data.** Whether typing rhythm data is biometric or otherwise sensitive information, and whether 30 days
   is proportionate (risk 9).
5. **Account retention.** Whether username accounts need an inactivity limit like guests (risk 15).
6. **Moderation log and requests.** Retention and content of the operator's private records (risk 8, retention.md).
7. **Confidentiality incidents.** The incident register and the notice to the Commission and to the people concerned
   (ss. 3.5 to 3.8) are not written yet; who writes them and when.
