/**
 * Help documents (#395, ADR 0010): long-form text in a typed bilingual module, as `/privacy` and `/guide`
 * do. One `HelpDoc` per language per page; the renderer (`components/help-screen.tsx`) and the content test
 * helpers take any `HelpDoc`, so a new help page is one file per language plus one route (the FAQ, #1034;
 * #1036). The FAQ renders each section as a question docket (`components/help-faq.tsx`).
 *
 * A text is a plain string with two kinds of token, resolved at render (`resolve.ts`):
 * - `{label:<catalog path>}`: a UI label the text quotes (`{label:lobby.start.button}` = `START`), read from
 *   the catalog of the same language, so a label is never retyped and a renamed button renames the help.
 * - `{n:<key>}`: a number from the code's constant (`numbers.ts`), never a literal.
 * The raw text holds no digit at all (content.test.ts).
 */
export type HelpText = string;

/** The section-level links a help page may offer (`components/help-screen.tsx` maps them to hrefs). */
export type HelpLinkKey = "welcome" | "reset" | "recover" | "signUp" | "privacy" | "firstRace";

export type HelpSection = {
  /** Stable kebab-case anchor, identical in every language (`/help/teachers#bots`). */
  readonly id: string;
  /** Sentence case in the content; the display role sets it in caps. */
  readonly heading: HelpText;
  readonly paragraphs: readonly HelpText[];
  /** Numbered steps, drawn as 7.4 docket rows (`STEP 01 | text`). */
  readonly steps?: readonly HelpText[];
  readonly list?: readonly HelpText[];
  /** 7.1 secondary links under the section's text (one row, wrapping on phones). */
  readonly links?: readonly HelpLinkKey[];
};

export type HelpDoc = readonly HelpSection[];
