"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { TEXT_ACTION } from "../proposal-ui";

/** The table as text, always with its «NO OFICIAL» mark. */
export function CopyTable({
  text,
  html,
  label,
  done,
}: {
  text: string;
  /** Also as a real table, for a document. */
  html?: string;
  label?: string;
  /** What is said once copied, when it is not a table. */
  done?: string;
}) {
  const t = useTranslations("StudentProposalPaper");
  const [state, setState] = useState<"idle" | "done" | "error">("idle");
  return (
    <>
      <button
        type="button"
        className={TEXT_ACTION}
        onClick={async () => {
          setState("idle");
          try {
            if (html && typeof ClipboardItem !== "undefined")
              await navigator.clipboard.write([
                new ClipboardItem({
                  "text/plain": new Blob([text], { type: "text/plain" }),
                  "text/html": new Blob([html], { type: "text/html" }),
                }),
              ]);
            else await navigator.clipboard.writeText(text);
            setState("done");
          } catch {
            setState("error");
          }
        }}
      >
        {label ?? t("copy")}
      </button>{" "}
      <span role="status">
        {state === "idle"
          ? null
          : state === "done"
            ? (done ?? t("copied"))
            : t("copyError")}
      </span>
    </>
  );
}
