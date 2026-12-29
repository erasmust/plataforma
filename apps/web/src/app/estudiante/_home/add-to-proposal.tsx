"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useState } from "react";
import { Button } from "../../../components/ui/button";
import { accountFetch } from "../../../lib/account-fetch";
import { reportSessionEnded } from "../../../lib/session-ended";
import { keepDestination, placeNow } from "../shell/keep-destination";
import { Icon } from "./icons";
import { ProposalMark } from "./status-icon";
import { BUTTON } from "./ui";
import { useConfirmation } from "./use-confirmation";

/**
 * «Añadir a mi propuesta» in the evidence of the student home (M6-05,
 * canvas InicioV2). Adds the whole block to the draft of the destination in
 * focus through POST /api/estudiante/propuestas/bloques, then refreshes the
 * server render, which marks the cell and updates «Tu propuesta». It never
 * saves a version: the message says so.
 */

type Add = {
  analysisId: string;
  blockId: string;
  expectedDraftId: string | null;
  expectedRevision: number | null;
  conflictBlock: number | null;
};

type Overlap = { blockId: string; origin: string[]; destination: string[] };

type State =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "added"; created: boolean }
  | { kind: "overlap"; overlaps: Overlap[] }
  | { kind: "conflict" | "not_ready" | "too_large" | "error" };

const join = (titles: string[]) => titles.join(" + ");

export function AddToProposal({
  add,
  inProposal,
  draftHref,
  destination,
  blockIndex,
  originTitles,
  main = false,
  destinationId,
  children,
}: {
  add: Add | null;
  inProposal: boolean;
  draftHref: string | null;
  destination: string;
  blockIndex: number;
  originTitles: string[];
  /** The main action of the page: a filled button and, once in, its link. */
  main?: boolean;
  /** The one in view, for a page that can also choose it on its own. */
  destinationId?: string | null;
  /** Secondary actions beside the button (the engine link). */
  children?: ReactNode;
}) {
  const t = useTranslations("StudentHomeAddToProposal");
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "idle" });
  // What it replaces was read from the draft and revision of this page.
  const confirmation = useConfirmation(
    `${add?.expectedDraftId}:${add?.expectedRevision}`,
  );
  const overlaps =
    state.kind === "overlap" && confirmation.asking ? state.overlaps : null;

  async function send(replaceBlockIds: string[] = []) {
    if (!add) return;
    const from = placeNow();
    setState({ kind: "pending" });
    try {
      const response = await accountFetch(
        "/api/estudiante/propuestas/bloques",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            analysisId: add.analysisId,
            blockId: add.blockId,
            expectedDraftId: add.expectedDraftId,
            expectedRevision: add.expectedRevision,
            replaceBlockIds,
          }),
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
        draftId?: string;
        created?: boolean;
        overlaps?: Overlap[];
      } | null;
      if (response.ok && payload?.draftId) {
        setState({ kind: "added", created: payload.created === true });
      } else if (payload?.error === "overlap" && payload.overlaps) {
        setState({ kind: "overlap", overlaps: payload.overlaps });
        confirmation.ask();
        return;
      } else if (
        payload?.error === "conflict" ||
        payload?.error === "not_ready" ||
        payload?.error === "too_large"
      ) {
        setState({ kind: payload.error });
        // Its question went away with the focus: it goes back to the button.
        confirmation.close();
      } else {
        setState({ kind: reportSessionEnded(response) ? "idle" : "error" });
        confirmation.close();
        return;
      }
      // The draft (or the analysis) is not what this page showed: ask the
      // server for the current page, which also marks the cell when added.
      if (destinationId) keepDestination(destinationId, from);
      router.refresh();
    } catch {
      setState({ kind: "error" });
      confirmation.close();
    }
  }

  const showAdd = add !== null && !inProposal && !overlaps;
  const label =
    add?.expectedRevision === null
      ? t("create")
      : originTitles.length > 1
        ? t("addBlock", { index: blockIndex, courses: join(originTitles) })
        : t("add");

  return (
    <div ref={confirmation.areaRef} className="flex flex-col gap-2.5">
      {inProposal && !main ? (
        <span className="inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm font-medium text-accent-text">
          <span className="inline-flex items-center gap-1.5">
            <ProposalMark />
            {t("inProposal")}
          </span>
          {draftHref ? (
            <Link
              href={draftHref}
              className="rounded-sm text-[13.5px] underline underline-offset-4 hover:text-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {t("openDraft")}
            </Link>
          ) : null}
        </span>
      ) : null}

      {showAdd && add.conflictBlock ? (
        <p className="text-[13px] text-pretty text-muted-foreground">
          {t("conflictHint", { index: add.conflictBlock })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {main && inProposal && draftHref ? (
          <Button asChild variant="outline" className={`bg-surface ${BUTTON}`}>
            <Link href={draftHref}>
              <Icon name="check" />
              {t("inProposal")}
            </Link>
          </Button>
        ) : null}
        {showAdd ? (
          <Button
            ref={confirmation.openerRef}
            type="button"
            onClick={() => send()}
            disabled={state.kind === "pending"}
            aria-busy={state.kind === "pending"}
            variant={main ? "default" : "secondary"}
            className={`h-auto text-left whitespace-normal ${BUTTON}`}
          >
            {state.kind === "pending" ? t("adding") : label}
          </Button>
        ) : null}
        {children}
      </div>

      {overlaps ? (
        <div className="flex flex-col gap-2.5 rounded-md border border-status-conditional-border bg-status-conditional-bg px-3.5 py-3">
          <p className="text-[13.5px] text-pretty text-foreground">
            {t("overlap", { count: overlaps.length })}
          </p>
          <ul className="flex flex-col gap-1 text-[13px] text-ink-2">
            {overlaps.map((o) => (
              <li key={o.blockId}>
                {join(o.origin)} <span aria-hidden="true">↔</span>
                <span className="sr-only"> {t("versus")} </span>
                {join(o.destination)}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => send(overlaps.map((o) => o.blockId))}
              className={BUTTON}
            >
              {t("replace", { count: overlaps.length })}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setState({ kind: "idle" });
                confirmation.close();
              }}
              className={BUTTON}
            >
              {t("cancel")}
            </Button>
          </div>
        </div>
      ) : null}

      <p
        role="status"
        className="text-[13px] text-pretty text-ink-2 empty:hidden"
      >
        {state.kind === "added"
          ? t(state.created ? "createdDone" : "addedDone", { destination })
          : state.kind === "conflict" ||
              state.kind === "not_ready" ||
              state.kind === "too_large" ||
              state.kind === "error"
            ? t(state.kind)
            : state.kind === "overlap" && !overlaps
              ? t("conflict")
              : null}
      </p>
    </div>
  );
}
