import { LINKS } from "@/features/landing";

/** A help file the `/help` index may list; its name and line are catalog chrome (`help.fileNames`). */
export type HelpFileKey = "teachers" | "firstRace";

/** The index's order: the teacher quick-start (#395), then the student first race (#1036). */
export const HELP_FILES: readonly HelpFileKey[] = ["teachers", "firstRace"];

export type ShippedHelpFile = { readonly key: HelpFileKey; readonly href: string };

/**
 * The help files the index lists (#1034 C2, the #875 rule): only those whose link is set in `LINKS`,
 * which links.test.ts checks against the pages of src/app. A new help file sets its path in `LINKS` and
 * appears here without a change to the page.
 */
export function shippedHelpFiles(
  links: Partial<Record<HelpFileKey, string>> = LINKS,
): ShippedHelpFile[] {
  return HELP_FILES.flatMap((key) => {
    const href = links[key];
    return href === undefined ? [] : [{ key, href }];
  });
}
