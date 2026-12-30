import type { ReactNode } from "react";
import { LINKS } from "@/features/landing";
import { catalogFor, fill, getLocale, type Locale, type Messages } from "@/i18n";
import { HELP_NUMBERS } from "../content/numbers";
import { resolveHelpText } from "../content/resolve";
import type { HelpDoc, HelpLinkKey, HelpText } from "../content/types";
import styles from "./help-screen.module.css";

/** Where a section's link goes (`HelpSection.link`): served pages only (#395 C8, links.test.ts). */
export const HELP_LINKS: Record<HelpLinkKey, string> = {
  welcome: LINKS.landing,
  reset: "/reset",
};

/** The head of a help page: catalog chrome (`help.teachers`), never long-form text. */
export type HelpHead = {
  kicker: string;
  heading: string;
  intro: string;
  rows: readonly (readonly string[])[];
};

const pad = (n: number) => String(n).padStart(2, "0");

/** A help text with its quoted labels in the label role and its numbers from the code's constants. */
function Rich({ text, catalog }: { text: HelpText; catalog: Messages }) {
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
 * A help page (#395, bible 14.3 "Help pages"): the Privacy page's reference-text pattern (form file on
 * newsprint, contents docket, numbered sections) with numbered steps as 7.4 docket rows. Any `HelpDoc`
 * renders here; `head` is the page's catalog chrome and `header` the site header (hidden in print).
 * Server Component only: no state, no script.
 */
export async function HelpScreen({
  header,
  doc,
  head,
}: {
  header: ReactNode;
  doc: (locale: Locale) => HelpDoc;
  head: (t: Messages) => HelpHead;
}) {
  const locale = await getLocale();
  const t = catalogFor(locale);
  const h = t.help;
  const sections = doc(locale);
  const top = head(t);
  return (
    <>
      <div className={styles.noPrint}>{header}</div>
      <main className={styles.screen} id="top">
        <header className={styles.file}>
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
        <div className={styles.layout}>
          <nav className={styles.toc} aria-label={h.tocLabel}>
            <div className={styles.tocHead}>
              <span className={styles.tag}>{h.tocTag}</span>
            </div>
            <ol className={styles.tocList}>
              {sections.map((section, i) => (
                <li key={section.id} className={styles.tocRow}>
                  <span className={styles.tocNum} aria-hidden="true">
                    {pad(i + 1)}
                  </span>
                  <a href={`#${section.id}`} className={styles.tocLink}>
                    <Rich text={section.heading} catalog={t} />
                  </a>
                </li>
              ))}
            </ol>
          </nav>
          <div className={styles.sections}>
            {sections.map((section, i) => (
              <section
                key={section.id}
                id={section.id}
                className={styles.section}
                aria-labelledby={`${section.id}-title`}
              >
                <div className={styles.sectionNum} aria-hidden="true">
                  № {pad(i + 1)}
                </div>
                <h2 id={`${section.id}-title`} className={styles.h2}>
                  <Rich text={section.heading} catalog={t} />
                </h2>
                {section.paragraphs.map((p) => (
                  <p key={p} className={styles.body}>
                    <Rich text={p} catalog={t} />
                  </p>
                ))}
                {section.steps ? (
                  <ol className={styles.steps} data-help-steps>
                    {section.steps.map((step, n) => (
                      <li key={step} className={styles.step}>
                        <span className={styles.stepNum}>{fill(h.step, { n: pad(n + 1) })}</span>
                        <span className={styles.stepText}>
                          <Rich text={step} catalog={t} />
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {section.list ? (
                  <ul className={styles.list}>
                    {section.list.map((item) => (
                      <li key={item}>
                        <Rich text={item} catalog={t} />
                      </li>
                    ))}
                  </ul>
                ) : null}
                {section.link ? (
                  <p className={styles.linkRow}>
                    <a href={HELP_LINKS[section.link]} className={styles.secondary}>
                      {h.links[section.link]}
                    </a>
                  </p>
                ) : null}
                <a href="#top" className={`${styles.backToTop} ${styles.noPrint}`}>
                  {h.backToTop}
                </a>
              </section>
            ))}
          </div>
        </div>
      </main>
    </>
  );
}
