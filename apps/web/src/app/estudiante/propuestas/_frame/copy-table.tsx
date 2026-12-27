"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { TEXT_ACTION } from "../proposal-ui";

/** The table as text, always with its «NO OFICIAL» mark. */
export function CopyTable({ text }: { text: string }) {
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
            await navigator.clipboard.writeText(text);
            setState("done");
          } catch {
            setState("error");
          }
        }}
      >
        {t("copy")}
      </button>{" "}
      <span role="status">
        {state === "idle" ? null : t(state === "done" ? "copied" : "copyError")}
      </span>
    </>
  );
}
