import { describe, expect, it } from "vitest";
import { INTERNAL_REQUEST_ID } from "@fifth-copy/protocol";
import { acceptRequestId, newRequestId } from "./request-id";

// #1008: the race server's one helper that makes or validates a request id (C2, C4).
describe("request ids (race server)", () => {
  it("a fresh id is 16 random bytes in lowercase hex, different each time", () => {
    const a = newRequestId();
    const b = newRequestId();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).toMatch(INTERNAL_REQUEST_ID);
    expect(a).not.toBe(b);
  });

  it("keeps a well-formed id", () => {
    expect(acceptRequestId("6f1c2a4e-8b9d-4c3e-9f0a-1b2c3d4e5f60")).toBe(
      "6f1c2a4e-8b9d-4c3e-9f0a-1b2c3d4e5f60",
    );
    expect(acceptRequestId("abcd_EF9")).toBe("abcd_EF9");
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["empty", ""],
    ["too short", "a".repeat(7)],
    ["too long", "a".repeat(65)],
    ["a newline", `${"a".repeat(16)}\n{"level":"error"}`],
    ["a quote", `${"a".repeat(16)}"`],
    ["a space", "abcd efgh"],
  ])("replaces a %s id with a fresh one, never the value", (_, value) => {
    const id = acceptRequestId(value);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(id).not.toBe(value);
  });
});
