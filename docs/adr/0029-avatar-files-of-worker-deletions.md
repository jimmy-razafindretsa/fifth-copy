---
id: "0029"
title: How a deletion run by the worker removes the user's avatar files
status: proposed
category: architecture
scope: ["src/features/identity/jobs/purge-inactive-guests.ts", "src/worker/deletion-steps.ts"]
supersedes: []
rule: A deletion the worker runs must not leave a user's avatar files behind; until this ADR is decided, the guest purge keeps every guest that has an avatar (`avatarKey` set) and counts it in its log line.
---

# 0029. How a deletion run by the worker removes the user's avatar files

## Context
Card #86 adds the weekly guest purge (`identity.purge-guests`), a worker job (ADR 0011) that deletes
guests inactive for 12 months through `deleteUser` (#81): every feature's rows in one transaction, then
the avatar files under `AVATAR_DIR`.

Avatar files live on the web service's `avatars` volume only (ADR 0014; ADR 0019: a Railway volume is
attached to one service, and the worker gets no `AVATAR_DIR`). In the worker, `FsAvatarStore.delete`
removes a directory that does not exist there and succeeds, so the files on the web volume would stay
behind for a user whose rows are gone. That breaks docs/privacy/retention.md ("Avatars: until replaced,
rejected or the account is deleted"). Guests may upload an avatar (`uploadAvatar`).

The discovered card #1015 (a worker job that sweeps orphaned avatar directories) meets the same wall:
the worker cannot list the web volume. Whatever this ADR picks also decides how #1015 is built.

Until this is decided, the purge selects only guests with `avatarKey = null` (no files) and logs how many
it kept (`keptWithAvatar`), so nothing is orphaned and nothing is deleted that the docs do not promise.

This is a human decision (PROTOCOL 5a item 4): every way out changes who calls the internal API, or
where avatar files live.

## Decision
Open. Options for the human:

A. **The worker asks the web to delete.** A new HMAC route on the web, e.g.
`POST /api/internal/users/:id/delete`, runs `deleteUser` (rows, then files on the web volume). The
worker signs with a secret of its own (a new `WORKER_INTERNAL_SECRET` on web and worker), never the race
server's. The worker keeps selecting the ids and the bounds; the deletion runs where the files are.
Small change; adds a caller and a secret to the internal API (ADR 0008's HMAC contract).

B. **Avatars move to storage both services reach** (a Railway bucket behind `AvatarStore`). The worker
deletes the files itself. Larger change: storage, backups (ADR 0019 volume schedule) and the privacy
inventory move with it.

C. **The web removes orphans.** The worker deletes rows only; the web deletes avatar directories whose
user no longer exists. The web has no scheduler (ADR 0011 keeps jobs out of requests), so this needs a
trigger: it reopens ADR 0011.

Recommended: A.

## Consequences
- Until decided, guests with an avatar are kept past 12 months; the privacy page keeps the guest purge
  in the future tense, and retention.md names this ADR in its "Enforced by" column.
- After A or B, the purge drops its `avatarKey: null` filter and the privacy page moves to the present
  tense.

## Alternatives considered
- Delete the rows and leave the files: orphaned personal data, against retention.md. Rejected.
- Mount the volume in the worker: a Railway volume attaches to one service. Not possible.
