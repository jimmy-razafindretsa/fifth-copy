import { AUTH_LINKS } from "@/features/identity";
import { LINKS } from "@/features/landing";
import type { Messages } from "@/i18n";
import { HELP_NUMBERS } from "../content/numbers";
import { resolveHelpText } from "../content/resolve";
import type { HelpLinkKey, HelpText } from "../content/types";
import styles from "./help-screen.module.css";

/** Where a section's link goes (`HelpSection.links`): served pages only (#395 C8, #1034, links.test.ts). */
export const HELP_LINKS: Record<HelpLinkKey, string> = {
  welcome: LINKS.landing,
  reset: "/reset",
  recover: AUTH_LINKS.recover,
  signUp: AUTH_LINKS.signUp,
  privacy: LINKS.privacy,
  firstRace: LINKS.firstRace,
};

/** The head of a help page: catalog chrome (`help.teachers`, `help.faq`), never long-form text. */
export type HelpHead = {
  kicker: string;
  heading: string;
  intro: string;
  rows: readonly (readonly string[])[];
};

export const pad = (n: number) => String(n).padStart(2, "0");

/** A help text with its quoted labels in the label role and its numbers from the code's constants. */
export function Rich({ text, catalog }: { text: HelpText; catalog: Messages }) {
  return resolveHelpText(text, catalog, HELP_NUMBERS).map((part, i) =>
    part.kind === "label" ? (
      <span key={i} className={styles.label} data-help-label={part.key}>
        {part.value}
      </span>
    ) : part.kind === "number" ? (
      <span key={i} data-help-number={part.key}>
        {part.value}
      </span>
    ) : (
      part.value
    ),
  );
}

/**
 * The form file on newsprint (bible 14.3 "Help pages"): kicker, the page's one H1, the intro and the 7.4
 * docket. A help file under `/help` adds the way back to the front page (`back`, #1034 C7).
 */
export function FileHead({ top, back }: { top: HelpHead; back?: { href: string; label: string } }) {
  return (
    <header className={styles.file}>
      {back ? (
        <a href={back.href} className={`${styles.back} ${styles.noPrint}`}>
          {back.label}
        </a>
      ) : null}
      <div className={styles.kicker}>{top.kicker}</div>
      <h1 className={styles.title}>{top.heading}</h1>
      <p className={styles.intro}>{top.intro}</p>
      <dl className={styles.docket}>
        {top.rows.map(([label, value]) => (
          <div key={label} className={styles.row}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </header>
  );
}

/** A section's 7.1 secondary links, in one row that wraps. */
export function SectionLinks({
  links,
  labels,
}: {
  links: readonly HelpLinkKey[] | undefined;
  labels: Messages["help"]["links"];
}) {
  if (!links || links.length === 0) return null;
  return (
    <p className={styles.linkRow}>
      {links.map((key) => (
        <a key={key} href={HELP_LINKS[key]} className={styles.secondary}>
          {labels[key]}
        </a>
      ))}
    </p>
  );
}
