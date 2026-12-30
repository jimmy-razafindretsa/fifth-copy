import type { HelpText } from "./types";

/** One piece of a resolved help text: plain words, a quoted UI label, or a number from a constant. */
export type HelpPart =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "label"; readonly value: string; readonly key: string }
  | { readonly kind: "number"; readonly value: string; readonly key: string };

/** `{label:lobby.start.button}` or `{n:maxBots}` (types.ts). */
export const TOKEN = /\{(label|n):([\w.-]+)\}/g;

/** The string at a dotted path of a catalog, or undefined when the path does not end on a string. */
export function labelAt(catalog: unknown, path: string): string | undefined {
  let node: unknown = catalog;
  for (const segment of path.split(".")) {
    if (node === null || typeof node !== "object" || !(segment in node)) return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return typeof node === "string" ? node : undefined;
}

/**
 * Splits a help text into parts, the labels read from `catalog` (the page's language) and the numbers
 * from `numbers`. A reference no catalog holds, a label with a placeholder or an unknown number throws:
 * the page fails loudly instead of printing a token (content.test.ts runs every text through this).
 */
export function resolveHelpText(
  text: HelpText,
  catalog: unknown,
  numbers: Readonly<Record<string, number>>,
): HelpPart[] {
  const parts: HelpPart[] = [];
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const [token, kind, key] = match as unknown as [string, "label" | "n", string];
    if (match.index > last) parts.push({ kind: "text", value: text.slice(last, match.index) });
    if (kind === "label") {
      const value = labelAt(catalog, key);
      if (value === undefined || /[{}]/.test(value)) {
        throw new Error(`help: no catalog label "${key}"`);
      }
      parts.push({ kind: "label", value, key });
    } else {
      const value = numbers[key];
      if (value === undefined) throw new Error(`help: no number "${key}"`);
      parts.push({ kind: "number", value: String(value), key });
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push({ kind: "text", value: text.slice(last) });
  return parts;
}

/** The text as a reader sees it, in one string. */
export function plainHelpText(
  text: HelpText,
  catalog: unknown,
  numbers: Readonly<Record<string, number>>,
): string {
  return resolveHelpText(text, catalog, numbers)
    .map((p) => p.value)
    .join("");
}
