import "server-only";
import { isIP } from "node:net";
import { cookies, headers } from "next/headers";
import { env } from "@/env";
import { GUEST_COOKIE } from "../auth";
import { verifyGuestCookie } from "../auth/guest-cookie";

/**
 * Reverse proxies in front of the web app that append to `X-Forwarded-For` (ADR 0012: one Caddy,
 * ADR 0020). The client IP is the hop this many entries from the end: the one the outermost
 * trusted proxy wrote from its TCP peer. Entries before it are client-supplied.
 */
export const TRUSTED_PROXY_HOPS = 1;

/** The subject of a request whose address is missing or not an IP literal. */
export const UNKNOWN_IP_SUBJECT = "ip:unknown";

/** Whether `subject` (from `requestSubject()`) is a guest from a valid guest cookie. */
export const isGuestSubject = (subject: string): boolean => subject.startsWith("guest:");

/** The eight 16-bit groups of a valid IPv6 literal (an embedded dotted tail and a zone allowed). */
function ipv6Groups(ip: string): number[] {
  let text = ip.replace(/%.*$/, "");
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (dotted) {
    const [a, b, c, d] = dotted.slice(2).map(Number) as [number, number, number, number];
    text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = "", tail] = text.split("::");
  const part = (s: string) => (s ? s.split(":") : []);
  const left = part(head);
  const right = tail === undefined ? [] : part(tail);
  const zeros = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((g) => parseInt(g, 16));
}

/**
 * `value` as an address subject key (#1035): an IPv4 literal as is; an IPv6 literal on its /64
 * prefix (`2001:db8:1:2::/64`: one subscriber line or LAN usually holds a whole /64, so its
 * addresses are one client address), except an IPv4-mapped one (`::ffff:a.b.c.d`), which is its
 * IPv4. Anything else is null.
 */
function ipLiteral(value: string | null | undefined): string | null {
  const ip = value?.trim().toLowerCase();
  if (!ip) return null;
  const family = isIP(ip);
  if (family === 4) return ip;
  if (family !== 6) return null;
  const g = ipv6Groups(ip);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff].join(".");
  }
  return `${g
    .slice(0, 4)
    .map((x) => x.toString(16))
    .join(":")}::/64`;
}

/**
 * Who a web rate limit counts (#207): the signed-in guest when the request carries a valid guest
 * cookie (`guest:<user id>`), else the client IP (`ip:<address>`), so a class behind one NAT that
 * already holds guest cookies is not one subject. The IP is the `TRUSTED_PROXY_HOPS`th
 * `X-Forwarded-For` entry from the end (else `X-Real-IP`), and only when it is an IP literal;
 * anything else is `ip:unknown`. Without a proxy (local dev) the header is client-controlled,
 * which is why production must run behind one.
 */
export async function requestSubject(): Promise<string> {
  const guest = verifyGuestCookie((await cookies()).get(GUEST_COOKIE)?.value, env.AUTH_SECRET);
  if (guest) return `guest:${guest}`;
  return requestIpSubject();
}

/**
 * The client IP subject of `requestSubject()` (`ip:<address>` or `ip:unknown`), whatever cookies the
 * request carries: for budgets a fresh guest cookie must not reset (#87: sign-in per client, sign-up).
 * An IPv6 address counts on its /64 (`ip:2001:db8:1:2::/64`), an IPv4-mapped one as its IPv4 (#1035).
 */
export async function requestIpSubject(): Promise<string> {
  const h = await headers();
  const forwarded = h.get("x-forwarded-for");
  const hop = forwarded ? forwarded.split(",").at(-TRUSTED_PROXY_HOPS) : h.get("x-real-ip");
  const ip = ipLiteral(hop);
  return ip ? `ip:${ip}` : UNKNOWN_IP_SUBJECT;
}
