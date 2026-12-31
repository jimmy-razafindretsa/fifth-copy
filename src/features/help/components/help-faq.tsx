import type { ReactNode } from "react";
import { catalogFor, fill, getLocale } from "@/i18n";
import { faqHelpFor } from "../content";
import { shippedHelpFiles } from "../content/files";
import { FileHead, pad, Rich, SectionLinks } from "./parts";
import styles from "./help-screen.module.css";

/**
 * The help front page, `/help` (#1034, bible 14.3 "Help pages"): the form file, then the index of the help
 * files (one 7.4 docket, a roll row per shipped file: name | line and its link), then the FAQ, one
 * **question docket** per question (the question in the header row beside its `Q.01` tag, the answer as
 * paragraphs, its links as 7.1 secondaries). Server Component only: no state, no script.
 */
export async function HelpFaqScreen({ header }: { header: ReactNode }) {
  const locale = await getLocale();
  const t = catalogFor(locale);
  const h = t.help;
  const questions = faqHelpFor(locale);
  const files = shippedHelpFiles();
  return (
    <>
      <div className={styles.noPrint}>{header}</div>
      <main className={styles.screen} id="top">
        <FileHead top={h.faq} />
        <div className={styles.column}>
          <section className={styles.group} aria-labelledby="help-files">
            <h2 id="help-files" className={styles.h2}>
              {h.faq.files}
            </h2>
            <ul className={styles.files} data-help-files>
              {files.map(({ key, href }) => (
                <li key={key} className={styles.fileRow}>
                  <span className={styles.fileName}>{h.fileNames[key].name}</span>
                  <span className={styles.fileBody}>
                    <span>{h.fileNames[key].line}</span>
                    <a href={href} className={styles.fileLink}>
                      {h.faq.open}
                      <span className="sr-only"> · {h.fileNames[key].name}</span>
                    </a>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <section className={styles.group} aria-labelledby="help-questions">
            <h2 id="help-questions" className={styles.h2}>
              {h.faq.questions}
            </h2>
            {questions.map((q, i) => (
              <section
                key={q.id}
                id={q.id}
                data-faq-question
                className={styles.question}
                aria-labelledby={`${q.id}-title`}
              >
                <div className={styles.questionHead}>
                  <span className={styles.tag} aria-hidden="true">
                    {fill(h.faq.question, { n: pad(i + 1) })}
                  </span>
                  <h3 id={`${q.id}-title`} className={styles.questionTitle}>
                    <Rich text={q.heading} catalog={t} />
                  </h3>
                </div>
                <div className={styles.answer}>
                  {q.paragraphs.map((p) => (
                    <p key={p} className={styles.answerText}>
                      <Rich text={p} catalog={t} />
                    </p>
                  ))}
                  {q.list ? (
                    <ul className={`${styles.list} ${styles.answerList}`}>
                      {q.list.map((item) => (
                        <li key={item}>
                          <Rich text={item} catalog={t} />
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  <SectionLinks links={q.links} labels={h.links} />
                </div>
              </section>
            ))}
          </section>
        </div>
      </main>
    </>
  );
}
