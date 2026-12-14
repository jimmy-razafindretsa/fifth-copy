"use client";

import { useId, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import type { DeleteMyDataResult } from "../../actions/delete-my-data-state";
import auth from "../auth.module.css";
import { DocketDialog, dialogStyles } from "../dialog/docket-dialog";
import styles from "./settings.module.css";

export type DeleteAccountLabels = {
  trigger: string;
  form: string;
  tag: string;
  title: string;
  body: string;
  /** The field's label: `TYPE YOUR USERNAME TO CONFIRM` or `TYPE DELETE TO CONFIRM`. */
  confirm: string;
  /** "Type <word> exactly." with the word already filled in. */
  hint: string;
  cancel: string;
  submit: string;
  pending: string;
  errorPrefix: string;
  errors: Record<DeleteMyDataResult["code"], string>;
};

type Phase =
  | { name: "idle" }
  | { name: "pending" }
  | { name: "error"; code: DeleteMyDataResult["code"]; message?: string };

/**
 * Delete my data (#81; bible 7.4 "Docket dialog", extension "Delete dialog"): the account section's
 * `DELETE MY DATA` opens a docket dialog naming what goes, with one field where the viewer types their
 * username (or `DELETE` for a guest). States: idle (the button waits for a typed word), pending
 * (`DELETING…`, `aria-busy`, nothing can be closed), error (the 7.4 inline error line; the typed word is
 * never echoed) and done (the action signs out and redirects to `/?deleted=1`, the final notice). The
 * server decides: this field only collects the word.
 */
export function DeleteAccount({
  action,
  labels,
}: {
  action: (form: FormData) => Promise<DeleteMyDataResult>;
  labels: DeleteAccountLabels;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [phase, setPhase] = useState<Phase>({ name: "idle" });
  const [, startTransition] = useTransition();
  const pending = phase.name === "pending";
  const titleId = `${id}-title`;
  const bodyId = `${id}-body`;
  const fieldId = `${id}-confirm`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;

  const close = () => {
    if (pending) return;
    setOpen(false);
    setTyped("");
    setPhase({ name: "idle" });
  };

  const submit = () => {
    if (pending || typed.trim() === "") return;
    const form = new FormData();
    form.set("confirmation", typed);
    setPhase({ name: "pending" });
    startTransition(async () => {
      try {
        // success redirects (the action never returns), so only a refusal lands here
        const result = await action(form);
        // a redirect may also resolve without a value while the router moves on: stay pending
        if (result) setPhase({ name: "error", code: result.code, message: result.message });
      } catch (error) {
        // the redirect to `/?deleted=1` surfaces as a thrown navigation signal: let Next handle it
        if (isRedirect(error)) throw error;
        setPhase({ name: "error", code: "failed" });
      }
    });
  };

  return (
    <>
      <Button
        variant="secondary"
        size="lg"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        data-delete-trigger=""
      >
        {labels.trigger}
      </Button>
      <DocketDialog
        open={open}
        onCancel={close}
        titleId={titleId}
        describedBy={bodyId}
        form={labels.form}
        tag={labels.tag}
        busy={pending}
        name="delete"
      >
        <form
          id={`${id}-form`}
          className={dialogStyles.body}
          data-phase={phase.name}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <h2 id={titleId} className={dialogStyles.title}>
            {labels.title}
          </h2>
          <p id={bodyId} className={styles.hint}>
            {labels.body}
          </p>
          <div className={auth.field}>
            <label htmlFor={fieldId} className={auth.label}>
              {labels.confirm}
            </label>
            <input
              id={fieldId}
              name="confirmation"
              className={auth.input}
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={64}
              value={typed}
              readOnly={pending}
              aria-invalid={phase.name === "error" && phase.code === "mismatch" ? true : undefined}
              aria-describedby={[hintId, phase.name === "error" ? errorId : null]
                .filter(Boolean)
                .join(" ")}
              onChange={(event) => {
                setTyped(event.target.value);
                if (phase.name === "error") setPhase({ name: "idle" });
              }}
            />
            <p id={hintId} className={auth.hint}>
              {labels.hint}
            </p>
          </div>
          {phase.name === "error" && (
            <div id={errorId} role="alert" className={styles.errorLine}>
              <span className={styles.errorPrefix}>{labels.errorPrefix}</span>{" "}
              {phase.message ?? labels.errors[phase.code]}
            </div>
          )}
        </form>
        <div className={dialogStyles.actions}>
          <Button variant="secondary" size="lg" onClick={close} disabled={pending}>
            {labels.cancel}
          </Button>
          <Button
            variant="danger"
            size="lg"
            type="submit"
            form={`${id}-form`}
            disabled={pending || typed.trim() === ""}
            aria-busy={pending || undefined}
            aria-describedby={phase.name === "error" ? errorId : undefined}
          >
            {pending ? labels.pending : labels.submit}
          </Button>
        </div>
      </DocketDialog>
    </>
  );
}

/** Next's redirect() throws an error whose digest starts with NEXT_REDIRECT. */
function isRedirect(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    typeof (error as { digest: unknown }).digest === "string" &&
    (error as { digest: string }).digest.startsWith("NEXT_REDIRECT")
  );
}
