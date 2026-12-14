import Link from "next/link";
import { Stamp } from "@/components/ui";
import { catalogFor } from "@/i18n";
import styles from "./deleted-notice.module.css";

/**
 * The final notice of "Delete my data" (#81 C5, C11; bible 7.4 extension "Delete dialog"): `/?deleted=1`
 * after the action signed the viewer out. The merge stamp docket's recipe (a 7.4 docket pinned to the
 * bottom of the viewport, named by its stamp, never a dialog), in both languages, French first: the
 * locale cookie is gone with the rest. The ink stamp (neutral paperwork) carries the French headline and
 * the English second line; DISMISS is a link back to `/` (no state of its own).
 */
export function DeletedNotice() {
  const fr = catalogFor("fr").settings.delete.notice;
  const en = catalogFor("en").settings.delete.notice;
  return (
    <section
      aria-label={`${fr.stamp} · ${en.stamp}`}
      data-deleted-notice=""
      className={styles.docket}
    >
      <div className={styles.stamp}>
        <Stamp size="md" tone="ink" rotation="auto" seed="deleted" lines={[fr.stamp, en.stamp]} />
      </div>
      <p lang="fr" className={styles.sentence}>
        {fr.sentence}
      </p>
      <p lang="en" className={styles.sentence}>
        {en.sentence}
      </p>
      <div className={styles.actions}>
        <Link href="/" className={styles.dismiss}>
          {/* one inline run: the flex link would drop the spaces around the dot */}
          <span>
            <span lang="fr">{fr.dismiss}</span>
            {" · "}
            <span lang="en">{en.dismiss}</span>
          </span>
        </Link>
      </div>
    </section>
  );
}
