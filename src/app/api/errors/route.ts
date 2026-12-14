import { env } from "@/env";
import { ERROR_REPORT_LIMITS, scrubText } from "@/lib/error-report";
import { limit, requestIpSubject, requestSubject, type LimitVerdict } from "@/server/limiter";
import { logger } from "@/server/logger";
import { errorReportSchema } from "./schema";

/**
 * Browser error reports (#1009, ADR 0028): the same-origin route the client reporter posts to. It
 * validates and logs, nothing else: one `error` line `error.report` with `source: "browser"`, the
 * release stamped by the logger and the five checked fields, then 204 without a body.
 *
 * Order: Origin (403), the shared limiter (429, ADR 0020, fails open: per client, then per client
 * IP, then app-wide, each spent only when the one before admitted the call), content type, size and
 * schema (400). Name, message and stack go through `scrubText` before the logger. It never logs a cookie, header, IP address, user agent, user id or query string.
 * It reads no Auth.js session and no user record; the signed guest cookie is read only inside
 * `requestSubject()` to pick the rate-limit bucket, and neither the cookie nor the guest id is logged.
 */

const bare = (status: number, headers?: HeadersInit) => new Response(null, { status, headers });

function first(value: string | null): string | null {
  return value?.split(",")[0]?.trim() || null;
}

/** The origins this app answers on: the configured app URL and the one the request came in on. */
function ownOrigins(request: Request): Set<string> {
  const own = new Set<string>();
  const add = (value: string) => {
    try {
      own.add(new URL(value).origin);
    } catch {
      // not a URL: not an origin of ours
    }
  };
  add(env.NEXT_PUBLIC_APP_URL);
  const url = new URL(request.url);
  const host =
    first(request.headers.get("x-forwarded-host")) ?? request.headers.get("host") ?? url.host;
  const proto = first(request.headers.get("x-forwarded-proto")) ?? url.protocol.replace(/:$/, "");
  add(`${proto}://${host}`);
  return own;
}

/** The body as text when it is at most `max` bytes, else null (stops reading past the cap). */
async function readCapped(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The three budgets in order; the first refusal stops (later ones are not spent). */
async function admit(): Promise<LimitVerdict> {
  const client = await limit("error-report", await requestSubject());
  if (!client.ok) return client;
  const address = await limit("error-report-ip", await requestIpSubject());
  if (!address.ok) return address;
  return limit("error-report-all", "all");
}

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (!origin || !ownOrigins(request).has(origin)) return bare(403);

  const verdict = await admit();
  if (!verdict.ok) {
    return bare(429, {
      "retry-after": String(Math.max(1, Math.ceil(verdict.retryAfterMs / 1000))),
    });
  }

  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") return bare(400);

  const raw = await readCapped(request, ERROR_REPORT_LIMITS.body);
  if (raw === null) return bare(400);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return bare(400);
  }
  const parsed = errorReportSchema.safeParse(json);
  if (!parsed.success) return bare(400);

  const { kind, name, message, stack, screen } = parsed.data;
  logger.error("error.report", {
    source: "browser",
    kind,
    name: scrubText(name),
    message: scrubText(message),
    stack: stack === undefined ? undefined : scrubText(stack),
    screen,
  });
  return bare(204);
}
