import "server-only";
import { env } from "@/env";
import {
  createWebLimit,
  type CodeAction,
  type CodeSubjects,
  type LimitAction,
  type LimitVerdict,
  type WebLimit,
} from "./core";

// The web app's rate limiter (#207, ADR 0020): features call `limit(action, subject)` with the
// subject from `requestSubject()` and render their own throttled state. Created lazily from
// `env.REDIS_URL` on the first call; fails open (see `core.ts`).

export {
  LIMITS,
  type CodeAction,
  type CodeSubjects,
  type LimitAction,
  type LimitVerdict,
} from "./core";
export { isGuestSubject, requestIpSubject, requestSubject } from "./subject";

let current: { url: string | undefined; limit: WebLimit & { close(): void } } | undefined;

function webLimit(): WebLimit {
  // `WEB_RATE_LIMIT=off` (Playwright, #716) disables the limiter as an absent URL does.
  const url = env.WEB_RATE_LIMIT === "off" ? undefined : env.REDIS_URL;
  // Keyed on the URL so a test that swaps the mocked env gets a fresh client.
  if (current?.url !== url || !current) {
    current?.limit.close();
    current = { url, limit: createWebLimit({ url, nodeEnv: env.NODE_ENV }) };
  }
  return current.limit;
}

export function limit(action: LimitAction, subject: string): Promise<LimitVerdict> {
  return webLimit()(action, subject);
}

/**
 * One attempt at a room code (`null`: unparsable) for a code action (#699): counted per
 * (client, code), behind the distinct-code budgets of the client, its address and the app (#1035)
 * for a code new to each. `who` is `{ client: requestSubject(), address: requestIpSubject() }`.
 * See `core.ts`.
 */
export function limitCode(
  action: CodeAction,
  who: CodeSubjects,
  code: string | null,
): Promise<LimitVerdict> {
  return webLimit().code(action, who, code);
}

/**
 * The distinct-code budgets of the client, its address and the app for room code `code` alone
 * (#1035), with no action bucket: spent before a room is read by its code where the caller has no
 * code action (the lobby page, a guest's race token). A code already admitted costs nothing.
 */
export function admitRoomCode(who: CodeSubjects, code: string | null): Promise<LimitVerdict> {
  return webLimit().admit(who, code);
}

/** Forgets the calls `subject` spent on `action` (#789); fails open. See `core.ts`. */
export function clearLimit(action: LimitAction, subject: string): Promise<void> {
  return webLimit().clear(action, subject);
}
