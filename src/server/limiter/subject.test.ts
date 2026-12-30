import { afterEach, describe, expect, it, vi } from "vitest";
import { UNKNOWN_IP_SUBJECT } from "./subject";

// #1035 C12: the address subject of `requestIpSubject()`: IPv4 as is, IPv6 on its /64 prefix,
// an IPv4-mapped IPv6 address as its IPv4, anything else `ip:unknown`.

const state = vi.hoisted(() => ({ headers: new Headers() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => state.headers,
}));
vi.mock("@/env", () => ({ env: { NODE_ENV: "test", AUTH_SECRET: "a".repeat(32) } }));

const { requestIpSubject, requestSubject } = await import("./subject");

const subjectOf = async (forwarded: string) => {
  state.headers = new Headers({ "x-forwarded-for": forwarded });
  return requestIpSubject();
};

afterEach(() => {
  state.headers = new Headers();
});

describe("requestIpSubject (#1035 C12)", () => {
  it("keys two addresses of one /64 on the same subject", async () => {
    const a = await subjectOf("2001:db8:1:2::1");
    const b = await subjectOf("2001:0DB8:0001:0002:ffff:eeee:dddd:cccc");
    expect(a).toBe("ip:2001:db8:1:2::/64");
    expect(b).toBe(a);
  });

  it("keys two /64s on different subjects", async () => {
    expect(await subjectOf("2001:db8:1:2::1")).not.toBe(await subjectOf("2001:db8:1:3::1"));
    expect(await subjectOf("2001:db8::1")).toBe("ip:2001:db8:0:0::/64");
    expect(await subjectOf("::1")).toBe("ip:0:0:0:0::/64");
    expect(await subjectOf("fe80::1:2:3:4")).toBe("ip:fe80:0:0:0::/64");
  });

  it("an IPv6 address with an embedded dotted tail keeps its /64", async () => {
    expect(await subjectOf("2001:db8:1:2::192.0.2.1")).toBe("ip:2001:db8:1:2::/64");
  });

  it("leaves IPv4 subjects unchanged", async () => {
    expect(await subjectOf("203.0.113.9")).toBe("ip:203.0.113.9");
    expect(await subjectOf("198.51.100.7, 203.0.113.10")).toBe("ip:203.0.113.10");
  });

  it("gives an IPv4-mapped IPv6 address its IPv4 subject", async () => {
    expect(await subjectOf("::ffff:203.0.113.9")).toBe("ip:203.0.113.9");
    expect(await subjectOf("::FFFF:cb00:7109")).toBe("ip:203.0.113.9");
    expect(await subjectOf("0:0:0:0:0:ffff:203.0.113.9")).toBe("ip:203.0.113.9");
  });

  it("is still ip:unknown for a missing or non-literal address", async () => {
    state.headers = new Headers();
    expect(await requestIpSubject()).toBe(UNKNOWN_IP_SUBJECT);
    for (const value of ["not-an-ip", "2001:db8::/64", "proxy.example", "198.51.100.7, "]) {
      expect(await subjectOf(value)).toBe(UNKNOWN_IP_SUBJECT);
    }
  });

  it("requestSubject without a guest cookie is the same address subject", async () => {
    state.headers = new Headers({ "x-forwarded-for": "2001:db8:1:2::99" });
    expect(await requestSubject()).toBe("ip:2001:db8:1:2::/64");
  });
});
