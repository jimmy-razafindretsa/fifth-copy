import { describe, expect, it } from "vitest";
import {
  createReportGate,
  ERROR_REPORT_LIMITS,
  reportFromErrorEvent,
  reportFromRejection,
  SCREEN_PATTERN,
  screenOf,
  scrubText,
  type ErrorReport,
} from "./error-report";

// #1009 C4: the pure payload builder of the browser error reporter (ADR 0028).

describe("screenOf", () => {
  it("keeps only the first path segment", () => {
    expect(screenOf("/lobby/ABCD")).toBe("/lobby");
    expect(screenOf("/watch/eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig")).toBe("/watch");
    expect(screenOf("/invite/abc123/extra")).toBe("/invite");
    expect(screenOf("/")).toBe("/");
    expect(screenOf("")).toBe("/");
  });

  it("drops a query or fragment and lower-cases the segment", () => {
    expect(screenOf("/Results?code=ABCD")).toBe("/results");
    expect(screenOf("/race#seat")).toBe("/race");
  });

  it("never passes a segment the route's pattern would refuse", () => {
    for (const path of ["/%41BCD", "/a b", `/${"x".repeat(33)}`, "/café", "//lobby"]) {
      expect(screenOf(path)).toMatch(SCREEN_PATTERN);
    }
    expect(screenOf(`/${"x".repeat(33)}`)).toBe("/");
    expect(screenOf("/%41BCD")).toBe("/");
  });
});

describe("reportFromErrorEvent", () => {
  it("maps an ErrorEvent's error and the pathname", () => {
    const error = new TypeError("x is not a function");
    const report = reportFromErrorEvent({ error, message: "Uncaught TypeError" }, "/lobby/ABCD");
    expect(report).toEqual({
      kind: "error",
      name: "TypeError",
      message: "x is not a function",
      stack: error.stack?.slice(0, ERROR_REPORT_LIMITS.stack),
      screen: "/lobby",
    });
  });

  it("uses the event message when the event carries no error object (a cross-origin script)", () => {
    expect(reportFromErrorEvent({ error: null, message: "Script error." }, "/")).toEqual({
      kind: "error",
      name: "Error",
      message: "Script error.",
      screen: "/",
    });
  });

  it("cuts every string to the schema's limits", () => {
    const error = new Error("m".repeat(1000));
    error.name = "N".repeat(500);
    error.stack = "s".repeat(5000);
    const report = reportFromErrorEvent({ error }, "/race/x");
    expect(report.name).toHaveLength(ERROR_REPORT_LIMITS.name);
    expect(report.message).toHaveLength(ERROR_REPORT_LIMITS.message);
    expect(report.stack).toHaveLength(ERROR_REPORT_LIMITS.stack);
    expect(JSON.stringify(report).length).toBeLessThan(ERROR_REPORT_LIMITS.body);
  });

  it("cuts by UTF-16 code unit without leaving a lone surrogate", () => {
    const report = reportFromErrorEvent({ error: new Error("a" + "\u{1F600}".repeat(400)) }, "/");
    expect(report.message.length).toBeLessThanOrEqual(ERROR_REPORT_LIMITS.message);
    expect(/[\uD800-\uDBFF]$/.test(report.message)).toBe(false);
  });
});

describe("the page's own path never rides along", () => {
  it("replaces the later path segments in message and stack, and drops URL queries", () => {
    const error = new Error("Lobby ABCD is closed");
    error.stack =
      "Error: Lobby ABCD is closed\n    at http://localhost:3000/lobby/ABCD?from=invite#x:3:5\n" +
      "    at http://localhost:3000/_next/static/chunks/app.js?v=1:1:2";
    const report = reportFromErrorEvent({ error }, "/lobby/ABCD");
    expect(JSON.stringify(report)).not.toContain("ABCD");
    expect(JSON.stringify(report)).not.toContain("from=invite");
    expect(report.message).toBe("Lobby [path] is closed");
    expect(report.stack).toContain("http://localhost:3000/lobby/[path]");
    expect(report.stack).toContain("http://localhost:3000/_next/static/chunks/app.js:1:2");
  });

  it("scrubs a percent-encoded segment in both forms", () => {
    const report = reportFromRejection(new Error("t=a b|a%20b"), "/watch/a%20b");
    expect(report.message).toBe("t=[path]|[path]");
  });

  it("scrubs a rejection that is not an Error", () => {
    expect(reportFromRejection("token tok123 expired", "/watch/tok123").message).toBe(
      "token [path] expired",
    );
  });
});

describe("scrubText", () => {
  const cases: [string, string, string][] = [
    [
      "an https query and fragment",
      "at https://h.test/a.js?v=1#x:3:5",
      "at https://h.test/a.js:3:5",
    ],
    ["a ws query", "socket ws://h.test/io/?EIO=4&sid=abc closed", "socket ws://h.test/io/ closed"],
    ["a wss query", "wss://h.test/io?token=zzz", "wss://h.test/io"],
    [
      "an extension URL",
      "at chrome-extension://abcdef/content.js?id=7#top:10:2",
      "at chrome-extension://abcdef/content.js:10:2",
    ],
    ["a relative URL", "GET /api/x?code=QWER failed", "GET /api/x failed"],
    ["a relative URL with a fragment", "(/settings/x#seat=3)", "(/settings/x)"],
    ["userinfo", "fetch https://user:pw@h.test/p failed", "fetch https://h.test/p failed"],
    [
      "an email",
      "no account for kid.name+1@school.example.org here",
      "no account for [email] here",
    ],
    ["an IPv4 address", "refused by 203.0.113.9:443", "refused by [ip]:443"],
    ["an IPv6 address", "peer 2001:db8:85a3:0:0:8a2e:370:7334 gone", "peer [ip] gone"],
    ["a compressed IPv6 address", "peer fe80::1ff:fe23:4567:890a gone", "peer [ip] gone"],
  ];
  it.each(cases)("removes %s", (_label, input, expected) => {
    expect(scrubText(input)).toBe(expected);
  });

  it("replaces everything after a dynamic route prefix, in absolute and relative URLs", () => {
    const out = scrubText("https://x.test/lobby/WXYZ?token=s /watch/tok_abc");
    expect(out).toBe("https://x.test/lobby/[path] /watch/[path]");
    expect(out).not.toMatch(/WXYZ|tok_abc/);
    for (const prefix of ["lobby", "race", "watch", "invite", "results"]) {
      expect(scrubText(`at http://h.test/${prefix}/Secret-1/x:3:5`)).toBe(
        `at http://h.test/${prefix}/[path]:3:5`,
      );
      expect(scrubText(`GET /${prefix}/Secret-1#y failed`)).toBe(`GET /${prefix}/[path] failed`);
      expect(scrubText(`("/${prefix}/abc")`)).toBe(`("/${prefix}/[path]")`);
    }
    expect(scrubText("wss://h.test/RACE/abc")).toBe("wss://h.test/RACE/[path]");
  });

  it("leaves script URLs under /_next/ and their line and column intact", () => {
    const frame =
      "at p (https://h.test/_next/static/chunks/app/lobby/%5Bcode%5D/page-1a2b.js:4:20)";
    expect(scrubText(frame)).toBe(frame);
    expect(scrubText("/_next/static/chunks/app/race/page.js:1:2")).toBe(
      "/_next/static/chunks/app/race/page.js:1:2",
    );
    expect(scrubText("see /lobby or /settings/x")).toBe("see /lobby or /settings/x");
  });

  it("keeps a stack frame's line and column and a plain message", () => {
    const frame = "at f (http://localhost:3000/_next/static/chunks/app-12ab.js:1:2)";
    expect(scrubText(frame)).toBe(frame);
    expect(scrubText("x is not a function")).toBe("x is not a function");
    expect(scrubText("Foo::bar at line 12:34")).toBe("Foo::bar at line 12:34");
  });
});

describe("the page path scrub ignores case", () => {
  it("scrubs a lower-case code in the URL and an upper-case one in the message", () => {
    const report = reportFromErrorEvent({ error: new Error("Room QWER closed") }, "/lobby/qwer");
    expect(report.message).toBe("Room [path] closed");
    const other = reportFromErrorEvent({ error: new Error("room qwer closed") }, "/lobby/QWER");
    expect(other.message).toBe("room [path] closed");
  });

  it("applies the URL rules to the report", () => {
    const error = new Error("GET /api/x?code=QWER from 10.0.0.7 for a@b.example failed");
    error.stack = "Error\n    at wss://user:pw@h.test/io?sid=1:1:2";
    const report = reportFromErrorEvent({ error }, "/");
    expect(report.message).toBe("GET /api/x from [ip] for [email] failed");
    expect(report.stack).toBe("Error\n    at wss://h.test/io:1:2");
  });
});

describe("reportFromRejection", () => {
  it("maps an Error reason", () => {
    const report = reportFromRejection(new RangeError("too far"), "/watch/tok");
    expect(report).toMatchObject({
      kind: "unhandledrejection",
      name: "RangeError",
      message: "too far",
      screen: "/watch",
    });
  });

  it("gives NonError for a reason that is not an Error", () => {
    expect(reportFromRejection("plain string", "/")).toEqual({
      kind: "unhandledrejection",
      name: "NonError",
      message: "plain string",
      screen: "/",
    });
    expect(reportFromRejection(undefined, "/").name).toBe("NonError");
    expect(reportFromRejection({ code: 7 }, "/").message).toBe("[object Object]");
  });

  it("survives a reason whose string conversion throws", () => {
    const hostile = {
      toString() {
        throw new Error("no");
      },
    };
    expect(reportFromRejection(hostile, "/")).toMatchObject({ name: "NonError", message: "" });
  });
});

describe("createReportGate", () => {
  const report = (name: string, message: string): ErrorReport => ({
    kind: "error",
    name,
    message,
    screen: "/",
  });

  it("lets an identical name and message through once", () => {
    const gate = createReportGate();
    expect(gate(report("Error", "a"))).toBe(true);
    expect(gate(report("Error", "a"))).toBe(false);
    expect(gate({ ...report("Error", "a"), kind: "unhandledrejection" })).toBe(false);
    expect(gate(report("Error", "b"))).toBe(true);
    expect(gate(report("TypeError", "a"))).toBe(true);
  });

  it("lets at most five reports through", () => {
    const gate = createReportGate();
    const sent = Array.from({ length: 8 }, (_, i) => gate(report("Error", `m${i}`)));
    expect(sent.filter(Boolean)).toHaveLength(ERROR_REPORT_LIMITS.perPage);
    expect(ERROR_REPORT_LIMITS.perPage).toBe(5);
  });
});
