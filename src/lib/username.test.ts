import { expect, it } from "vitest";
import { hasControlChar, normalizeUsername } from "./username";

it("folds case, width and surrounding space into one canonical form", () => {
  for (const typed of ["Ada", "ada", " ADA ", "Ａda"]) expect(normalizeUsername(typed)).toBe("ada");
});

it("keeps inner characters", () => {
  expect(normalizeUsername("Ada Lovelace-1")).toBe("ada lovelace-1");
});

it("flags every control character from U+0000 to U+001F (#812)", () => {
  for (let code = 0; code < 0x20; code++) {
    expect(hasControlChar(`ada${String.fromCharCode(code)}`)).toBe(true);
  }
});

it("does not flag a plain username, a space or a non-ASCII letter (#812)", () => {
  for (const text of ["", "ada", "Ada Lovelace-1", " ", "Ａda", "é\u007f"]) {
    expect(hasControlChar(text)).toBe(false);
  }
});
