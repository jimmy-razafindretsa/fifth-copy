/**
 * The text scrub of an `error.report` line (ADR 0028, #421): a copy of `scrubText` and `cut` from
 * `src/lib/error-report.ts`, because the race server never imports `src/` (ADR 0005, 0006).
 * `scripts/log-contract.test.ts` runs one case table through both copies so they cannot drift.
 */

/** `s` cut to `max` UTF-16 code units, without a lone high surrogate at the end. */
export function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
}

// The same rules as src/lib/error-report.ts (pinned by scripts/log-contract.test.ts).
/** An absolute URL of any scheme: its userinfo, query and fragment go; `:line:column` stays. */
const ABSOLUTE_URL =
  /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/?#@()]*@)?([^\s?#()"'`]*)(?:[?#][^\s()"'`]*?((?::\d+)*))?(?=[\s()"'`,\]]|$)/gi;
/** A relative URL (`/api/x?code=...`): its query and fragment go. */
const RELATIVE_URL =
  /(^|[\s("'`=,[])(\/[^\s?#()"'`]*)[?#][^\s()"'`]*?((?::\d+)*)(?=[\s()"'`,\]]|$)/g;
/** The dynamic routes (`src/app/<prefix>/[param]`): what follows the prefix is a code or a token. */
const DYNAMIC = "(?:lobby|race|watch|invite|results)";
const PATH_REST = "[^\\s?#()\"'`,\\]]+?((?::\\d+)*)(?=[\\s?#()\"'`,\\]]|$)";
/** A dynamic route right after a URL's origin (any scheme): the rest of the path goes. */
const ABSOLUTE_DYNAMIC = new RegExp(
  `(\\b[a-z][a-z0-9+.-]*:\\/\\/[^\\s/?#()"'\`]*\\/${DYNAMIC}\\/)${PATH_REST}`,
  "gi",
);
/** A relative URL that starts with a dynamic route; `/_next/` script paths never match. */
const RELATIVE_DYNAMIC = new RegExp(`(^|[\\s("'\`=,[])(\\/${DYNAMIC}\\/)${PATH_REST}`, "gi");
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4 = new RegExp(`\\b${OCTET}(?:\\.${OCTET}){3}\\b`, "g");
/** A run of hex digits and colons, checked by `isIpv6` (no lookbehind, so the start is captured). */
const IPV6_CANDIDATE = /(^|[^\w:.])([0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})(?![\w:.])/gi;

function isIpv6(s: string): boolean {
  const groups = s.split(":");
  const double = s.split("::").length - 1;
  if (double > 1) return false;
  const filled = groups.filter((g) => g !== "");
  if (filled.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return false;
  return double === 1 ? filled.length >= 1 && filled.length <= 7 : groups.length === 8;
}

/**
 * `s` without what a URL or a message can carry about a person: URL userinfo, queries and
 * fragments (any scheme, and relative URLs), the code or token after a dynamic route prefix
 * (`/lobby/[path]`), email addresses and IP addresses.
 */
export function scrubText(s: string): string {
  return s
    .replace(ABSOLUTE_URL, "$1$2$3")
    .replace(RELATIVE_URL, "$1$2$3")
    .replace(ABSOLUTE_DYNAMIC, "$1[path]$2")
    .replace(RELATIVE_DYNAMIC, "$1$2[path]$3")
    .replace(EMAIL, "[email]")
    .replace(IPV4, "[ip]")
    .replace(IPV6_CANDIDATE, (match, head: string, ip: string) =>
      isIpv6(ip) ? `${head}[ip]` : match,
    );
}
