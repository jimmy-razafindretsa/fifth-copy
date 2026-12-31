import type { Outfit } from "@/features/identity";

/** The links whose route has shipped (ARCHITECTURE 8.1 route list): the landing always offers them. */
type ShippedLinks = {
  home: string;
  play: string;
  how: string;
  guide: string;
  signIn: string;
  privacy: string;
  profile: string;
  /** The landing at a stable URL for a viewer, whose `/` is the Home menu (#943 C5). */
  landing: string;
  /** The landing's open-rooms docket (OPEN ROOMS on the Home menu, #943 C5). */
  rooms: string;
  /** The help front page: the help files' index and the FAQ (#1034); `HELP` in the footer's LEARN column. */
  help: string;
  /** The student first-race help file (#1036): the `/help` index and the teacher quick-start link it. */
  firstRace: string;
};

/**
 * Footer and personnel-file links the bible lists (14.1 items 5, 10) whose page is post-v1 (owner
 * decision 2026-11-10, #875): the locker, the teachers' page, about, terms and contact. A link appears
 * when its route ships: add its path here once its `page.tsx` exists and it comes back (links.test.ts
 * walks src/app); the catalog keys stay. Privacy shipped with #76, the Personnel file with #932.
 */
export type HeldBackLink = "locker" | "teachers" | "about" | "terms" | "contact";

/**
 * Where the landing's links go. The guide link is the special-characters guide, `/guide` (#999 C28, bible
 * 14.3 "How to type special characters"): the one guide href, read by the site header, the landing footer
 * and the Dawn report's tip (`REPORT_LINKS` of the results feature, #899), on every page. `how` stays the
 * landing's in-page "How a race runs" anchor.
 */
export const LINKS: ShippedLinks & Partial<Record<HeldBackLink, string>> = {
  home: "/",
  play: "#play",
  how: "#how",
  guide: "/guide",
  signIn: "/sign-in",
  privacy: "/privacy",
  profile: "/profile",
  landing: "/welcome",
  rooms: "/welcome#rooms",
  help: "/help",
  // the student first-race help file shipped with #1036: the `/help` index lists it
  firstRace: "/help/first-race",
  // the locker shipped with #943 (bible 14.2): `OPEN THE LOCKER →` is back on the landing (#875)
  locker: "/locker",
  // the teacher quick-start shipped with #395: `For teachers` is back in the footer's LEARN column
  teachers: "/help/teachers",
};

export type SocialKey = "github" | "linkedin" | "discord" | "youtube";
export type SocialLink = { key: SocialKey; tag: string; href: string };

/**
 * Aegis Corp. channels (bible 14.1 item 10): empty until the team publishes real profiles, so the social
 * row is not rendered (#875). Each entry is a profile URL, never a site's home page (links.test.ts).
 */
export const SOCIAL_LINKS: readonly SocialLink[] = [];

/**
 * The embeds generated from the bible's reference pages by scripts/embeds.ts (bible 15, 16). The live
 * feed is a recorded loop of the lobby scene since #552 (feed-media.ts), not an embed.
 */
export const EMBEDS = {
  clerk: "/3d/clerk.html",
  medal: "/3d/medal.html",
} as const;

/**
 * The clerk embed's URL: with the viewer's saved outfit as `?cfg=` (bible 15, #687) so the first frame
 * already wears it, or the plain page (a random issue) when nothing is saved.
 */
export function clerkEmbedSrc(outfit: Outfit | null, { locker = false } = {}): string {
  // the locker flag (bible 15): starts in the default outfit, a click waves; the saved one goes in cfg
  const params = [
    ...(locker ? ["locker=1"] : []),
    ...(outfit ? [`cfg=${encodeURIComponent(JSON.stringify(outfit))}`] : []),
  ];
  return params.length > 0 ? `${EMBEDS.clerk}?${params.join("&")}` : EMBEDS.clerk;
}
