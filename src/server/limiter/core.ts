import "server-only";
import { createHash } from "node:crypto";
import type { Redis } from "ioredis";
import { createLimiter, type LimitRule } from "@fifth-copy/limiter";
import { logger, type LogFields } from "../logger";
import { createRedisClient } from "../redis";

// The web app's side of the shared limiter (ADR 0020): one table of actions, one lazy Redis client,
// fail open. Reads no `env` itself: `index.ts` wires it to `env.REDIS_URL`; tests build their own.

export type LimitAction =
  | "join-by-code"
  | "mint-race-token"
  | "mint-race-token-new-guest"
  | "lobby-codes"
  | "lobby-codes-ip"
  | "lobby-codes-all"
  | "sign-in"
  | "sign-in-account"
  | "sign-up"
  | "avatar-upload"
  | "recovery"
  | "invite"
  | "invite-redeem"
  | "clerk-outfit"
  | "set-lobby-type"
  | "quick-race"
  | "password-reset-issue"
  | "password-reset-redeem"
  | "password-reset-redeem-account"
  | "recovery-redeem"
  | "recovery-redeem-account"
  | "guest-create"
  | "avatar-view"
  | "spectator-link"
  | "watch"
  | "delete-my-data"
  | "error-report"
  | "error-report-ip"
  | "error-report-all";

/** Actions counted per (subject, room code) by `limit.code` (#699). */
export type CodeAction = "join-by-code" | "mint-race-token-new-guest";

/**
 * Who one room-code attempt counts against (#1035): the client (`requestSubject()`: guest or IP)
 * and its address (`requestIpSubject()`, whatever cookie the request carries).
 */
export type CodeSubjects = { client: string; address: string };

/**
 * One rule per web action, counted per subject (`requestSubject()`: guest or IP). The room-code
 * actions (#699, ADR 0020 amendment) let a class behind one address share one code:
 * `join-by-code` and `mint-race-token-new-guest` (a mint without a guest cookie) count per
 * (subject, code), sized above a class of 100; `lobby-codes` counts the distinct codes a subject
 * tries, so guessing stays slow; `mint-race-token` counts per guest. `recovery` is defined for #120,
 * which wires it; `invite` and `invite-redeem` are #808's; the sign-in, sign-up and avatar rows are #87's. `clerk-outfit` (#687) counts the
 * clerk outfit saves of one viewer (`user:<id>`): one per REISSUE UNIFORM, 30 a minute is a click
 * every two seconds for a whole minute, well above a person trying uniforms on. `set-lobby-type`
 * (#114) counts one host's PUBLIC / PRIVATE changes (`user:<id>`), on the same 30 a minute.
 * `password-reset-issue` (#788) counts the reset codes one host issues (`user:<id>`), refusals
 * included, so a host cannot probe accounts quickly: 5 an hour. The `/reset` redeem (#789, owner
 * decision 2026-11-04) has two budgets, both spent before any lookup: `password-reset-redeem`
 * per client (`requestSubject()`, 30 an hour, so a class behind one address can still reset), then
 * `password-reset-redeem-account` per account (`reset:<usernameNormalized>`, 5 an hour), counted only
 * when the client budget admitted the attempt; issuing a new code clears the account budget.
 */
export const LIMITS = {
  "join-by-code": { max: 120, windowMs: 60_000 },
  "mint-race-token": { max: 10, windowMs: 60_000 },
  "mint-race-token-new-guest": { max: 120, windowMs: 60_000 },
  "lobby-codes": { max: 20, windowMs: 60_000 },
  // Room codes, behind `lobby-codes` (#1035, the #1009 pattern): the distinct codes tried from one
  // client address (`requestIpSubject()`, so a fresh guest cookie adds no budget), then app-wide
  // (one fixed subject), each counted once per code new to it in the window. A class behind one
  // school address types one code, counted once; distinct codes come from typos and from several
  // rooms opening at once. 60 is three classes of 30 opening their rooms in the same minute with a
  // third of the students mistyping once, three times the per-client budget. 3000 app-wide is a
  // thousand rooms opening in one minute with the same typo rate, far above the pilot's load.
  "lobby-codes-ip": { max: 60, windowMs: 60_000 },
  "lobby-codes-all": { max: 3000, windowMs: 60_000 },
  // Account entry points (#87, ADR 0009 "Hardening"): sign-in 30 per 15 min per client IP, then 10 per
  // 15 min per account (`signin:<usernameNormalized>`, counted only when the client was admitted; the
  // action and the Auth.js credentials callback both spend them); sign-up 10 per hour per client IP;
  // avatar upload 5 per minute per viewer (`user:<id>`).
  "sign-in": { max: 30, windowMs: 15 * 60_000 },
  "sign-in-account": { max: 10, windowMs: 15 * 60_000 },
  "sign-up": { max: 10, windowMs: 60 * 60_000 },
  "avatar-upload": { max: 5, windowMs: 60_000 },
  recovery: { max: 5, windowMs: 60 * 60_000 },
  invite: { max: 20, windowMs: 60_000 },
  // Invite links (#808, ADR 0008): `invite` counts the links one host issues (`user:<id>`);
  // `invite-redeem` counts the redeems and peeks of one client (`requestSubject()`).
  "invite-redeem": { max: 20, windowMs: 60_000 },
  "clerk-outfit": { max: 30, windowMs: 60_000 },
  "set-lobby-type": { max: 30, windowMs: 60_000 },
  // QUICK RACE (#128) counts one client's presses (`requestSubject()`: the guest, else the IP), before
  // any lookup or write: each can open a room on the race server.
  "quick-race": { max: 20, windowMs: 60_000 },
  "password-reset-issue": { max: 5, windowMs: 60 * 60_000 },
  "password-reset-redeem": { max: 30, windowMs: 60 * 60_000 },
  "password-reset-redeem-account": { max: 5, windowMs: 60 * 60_000 },
  // The recovery code redeem (#46) takes the same two budgets, client first, then the account
  // (`recovery:<usernameNormalized>`); a success clears the account budget.
  "recovery-redeem": { max: 30, windowMs: 60 * 60_000 },
  "recovery-redeem-account": { max: 5, windowMs: 60 * 60_000 },
  // Guest creation by a settings save (#840): per client IP (`requestIpSubject()`, a fresh guest
  // cookie must not reset it), spent only when the save would mint a guest; sized above a class of
  // 100 behind one address, as `mint-race-token-new-guest`.
  "guest-create": { max: 120, windowMs: 60_000 },
  // Another typist's avatar (#880, ADR 0022): one viewer's lookups (`user:<id>`), spent before the
  // race server is asked. A full 30-desk roll is 29 portraits per version and size, so 240 a minute
  // is a few rolls a minute; the owner's own avatar is never counted.
  "avatar-view": { max: 240, windowMs: 60_000 },
  // Spectator links (#999 C12, ADR 0008): `spectator-link` counts the links one host issues
  // (`user:<id>`), as `invite`; `watch` counts one client's spectator mints through a link
  // (`requestSubject()`), spent before the token is looked up, sized above a class behind one address.
  "spectator-link": { max: 20, windowMs: 60_000 },
  watch: { max: 120, windowMs: 60_000 },
  // Delete my data (#81): one viewer's confirmations (`user:<id>`), spent before the typed word is
  // checked, so the confirmation cannot be guessed at speed.
  "delete-my-data": { max: 5, windowMs: 15 * 60_000 },
  // Browser error reports (#1009, ADR 0028): one client's `POST /api/errors` (`requestSubject()`),
  // spent before the body is read; a page sends at most 5, so 10 a minute is two broken pages.
  "error-report": { max: 10, windowMs: 60_000 },
  // ...then per client IP (`requestIpSubject()`, so fresh guest cookies do not add budget), sized for
  // a class behind one address, then one app-wide ceiling (subject `all`): reports are best effort.
  "error-report-ip": { max: 120, windowMs: 60_000 },
  "error-report-all": { max: 600, windowMs: 60_000 },
} as const satisfies Record<LimitAction, LimitRule>;

/** Prefix of the web app's limiter keys: `web:rl:<action>:<subjectKey(subject)>`. */
export const WEB_LIMITER_PREFIX = "web";
/** A limiter call slower than this is treated as Redis being unavailable (fail open). */
export const LIMIT_TIMEOUT_MS = 250;
/** A subject kept as is in its Redis key: short and of a safe charset (guest ids, IP literals). */
const SAFE_SUBJECT = /^[A-Za-z0-9:._-]{1,64}$/;

/**
 * The key part of `subject`: itself when it is short and of a safe charset, else `h:` and its
 * SHA-256 (hex), so no subject can shape the key and two long subjects never collide.
 */
export function subjectKey(subject: string): string {
  if (SAFE_SUBJECT.test(subject)) return subject;
  return `h:${createHash("sha256").update(subject).digest("hex")}`;
}

/** Marker key of a (subject, code) pair the `lobby-codes` budget admitted in the window. */
const CODE_ADMITTED = "lobby-code-admitted";
/** The subject of the app-wide `lobby-codes-all` budget. */
export const APP_SUBJECT = "all";

/** The distinct-code budgets of one attempt, in order, each with its own admitted-code marker. */
const CODE_BUDGETS = [
  ["lobby-codes", CODE_ADMITTED],
  ["lobby-codes-ip", `${CODE_ADMITTED}-ip`],
  ["lobby-codes-all", `${CODE_ADMITTED}-all`],
] as const;

export type LimitVerdict = { ok: boolean; retryAfterMs: number };
export type WebLimit = ((action: LimitAction, subject: string) => Promise<LimitVerdict>) & {
  /**
   * One attempt of `who` at room code `code` (`null`: unparsable) for `action`. Three distinct-code
   * budgets come first, in order, each stopping the call when it refuses (#1035): `lobby-codes` per
   * client, `lobby-codes-ip` per address, `lobby-codes-all` app-wide. A code new to a budget's
   * subject in the window spends one call there, atomically with its admission (a refused one is
   * not admitted, so retrying it is refused again; concurrent first calls spend once, #701); `null`
   * spends one on every call. Then the call counts against `action` per (client, code). Fails open
   * like `limit`.
   */
  code(action: CodeAction, who: CodeSubjects, code: string | null): Promise<LimitVerdict>;
  /**
   * The three distinct-code budgets of `code` alone, without an action bucket (#1035): what a read
   * of a room by its code spends (the lobby page, a guest's race token). A code already admitted
   * for every subject costs nothing, so a class behind one address reloading its room's page is
   * never refused. Fails open like `limit`.
   */
  admit(who: CodeSubjects, code: string | null): Promise<LimitVerdict>;
  /**
   * Forgets the calls `subject` spent on `action` (#789: a new reset code clears its account's
   * redeem budget). Fails open like `limit`: a Redis error or timeout is one warning, never a throw.
   */
  clear(action: LimitAction, subject: string): Promise<void>;
};
type Warn = (msg: string, fields: LogFields) => void;

const ALLOW: LimitVerdict = { ok: true, retryAfterMs: 0 };

export const defaultWarn: Warn = (msg, fields) => logger.warn(msg, fields);

/**
 * `url` absent: every call is allowed (one warning in production). Otherwise the Redis client is
 * created on the first call. When Redis fails or answers slower than `timeoutMs`, the call is
 * allowed and one warning is logged per outage (a lobby join must not depend on Redis); the race
 * server, by contrast, fails closed. Logs carry no URL, subject or payload.
 */
export function createWebLimit({
  url,
  nodeEnv,
  warn = defaultWarn,
  timeoutMs = LIMIT_TIMEOUT_MS,
  appSubject = APP_SUBJECT,
}: {
  url: string | undefined;
  nodeEnv: "development" | "test" | "production";
  warn?: Warn;
  timeoutMs?: number;
  /** The subject of the app-wide budget; tests give their own so parallel files never share it. */
  appSubject?: string;
}): WebLimit & { close(): void } {
  if (!url) {
    let warned = nodeEnv !== "production";
    const disabled = async () => {
      if (!warned) {
        warned = true;
        warn("rate limiter disabled", { cause: "REDIS_URL not set" });
      }
      return ALLOW;
    };
    return Object.assign(disabled, {
      code: disabled,
      admit: disabled,
      clear: async () => void (await disabled()),
      close: () => {},
    });
  }

  let redis: Redis | undefined;
  let limiter: ReturnType<typeof createLimiter> | undefined;
  let down = false;
  const failOpen = (cause: string) => {
    if (!down) {
      down = true;
      warn("rate limiter unavailable, allowing", { cause });
    }
    return ALLOW;
  };
  const client = () => {
    if (!limiter) {
      // Reconnect errors are reported through `failOpen` by the calls; never with the URL.
      redis = createRedisClient(url);
      limiter = createLimiter(redis, { prefix: WEB_LIMITER_PREFIX });
    }
    return limiter;
  };

  /** Runs one Redis call with the timeout; `undefined` when it failed open. */
  const guarded = async <T>(call: () => Promise<T>): Promise<T | undefined> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    let pending: Promise<T>;
    try {
      pending = call();
    } catch (err) {
      failOpen((err as NodeJS.ErrnoException).code ?? "error");
      return undefined;
    }
    // A call that loses the race must not surface as an unhandled rejection later.
    pending.catch(() => undefined);
    try {
      const result = await Promise.race([pending, timeout]);
      if (result === "timeout") {
        failOpen("timeout");
        return undefined;
      }
      down = false;
      return result;
    } catch (err) {
      failOpen((err as NodeJS.ErrnoException).code ?? "error");
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };

  const count = async (key: string, rule: LimitRule): Promise<LimitVerdict | undefined> => {
    const verdict = await guarded(() => client().limit(key, rule));
    return verdict && { ok: verdict.ok, retryAfterMs: verdict.retryAfterMs };
  };

  const limit = async (action: LimitAction, subject: string): Promise<LimitVerdict> =>
    (await count(`${action}:${subjectKey(subject)}`, LIMITS[action])) ?? ALLOW;

  /** The distinct-code budgets in order; `undefined` when Redis failed open. */
  const admitCodes = async (
    who: CodeSubjects,
    roomCode: string | null,
  ): Promise<LimitVerdict | undefined> => {
    const subjects = [who.client, who.address, appSubject];
    for (const [i, [budget, marker]] of CODE_BUDGETS.entries()) {
      const key = `${budget}:${subjectKey(subjects[i]!)}`;
      // One atomic call per budget (#701): concurrent first calls of one code spend it once.
      const verdict =
        roomCode === null
          ? await count(key, LIMITS[budget])
          : await guarded(() =>
              client().admit(
                key,
                `${marker}:${subjectKey(`${subjects[i]}:${roomCode}`)}`,
                LIMITS[budget],
              ),
            );
      // Redis down or slow: allowed now, without waiting on the remaining budgets.
      if (!verdict) return undefined;
      if (!verdict.ok) return { ok: false, retryAfterMs: verdict.retryAfterMs };
    }
    return ALLOW;
  };

  const admit = async (who: CodeSubjects, roomCode: string | null): Promise<LimitVerdict> =>
    (await admitCodes(who, roomCode)) ?? ALLOW;

  const code = async (
    action: CodeAction,
    who: CodeSubjects,
    roomCode: string | null,
  ): Promise<LimitVerdict> => {
    const budgets = await admitCodes(who, roomCode);
    if (!budgets?.ok || roomCode === null) return budgets ?? ALLOW;
    const pair = subjectKey(`${who.client}:${roomCode}`);
    return (await count(`${action}:${pair}`, LIMITS[action])) ?? ALLOW;
  };

  const clear = async (action: LimitAction, subject: string): Promise<void> => {
    await guarded(() => client().clear(`${action}:${subjectKey(subject)}`));
  };

  return Object.assign(limit, { code, admit, clear, close: () => redis?.disconnect() });
}
