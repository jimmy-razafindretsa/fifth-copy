import type { ReactNode } from "react";
import { LINKS } from "@/features/landing";
import { catalogFor, fill, getLocale, type Locale, type Messages } from "@/i18n";
import type { HelpDoc } from "../content/types";
import { FileHead, pad, Rich, SectionLinks, type HelpHead } from "./parts";
import styles from "./help-screen.module.css";

export { HELP_LINKS, type HelpHead } from "./parts";

/**
 * A help page (#395, bible 14.3 "Help pages"): the Privacy page's reference-text pattern (form file on
 * newsprint, contents docket, numbered sections) with numbered steps as 7.4 docket rows. Any `HelpDoc`
 * renders here; `head` is the page's catalog chrome and `header` the site header (hidden in print). The
 * form file links back to the help front page, `/help` (#1034 C7). Server Component only: no state, no
 * script. `projected` (#1036) is the short page a teacher puts on the class projector: from 1440px wide the
 * sections sit in a two-column grid with no contents docket, so the whole page fits one 1920x1080 screen.
 */
export async function HelpScreen({
  header,
  doc,
  head,
  projected = false,
}: {
  header: ReactNode;
  doc: (locale: Locale) => HelpDoc;
  head: (t: Messages) => HelpHead;
  projected?: boolean;
}) {
  const locale = await getLocale();
  const t = catalogFor(locale);
  const h = t.help;
  const sections = doc(locale);
  return (
    <>
      <div className={styles.noPrint}>{header}</div>
      <main className={projected ? `${styles.screen} ${styles.projected}` : styles.screen} id="top">
        <FileHead top={head(t)} back={{ href: LINKS.help, label: h.back }} />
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
                <SectionLinks links={section.links} labels={h.links} />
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
