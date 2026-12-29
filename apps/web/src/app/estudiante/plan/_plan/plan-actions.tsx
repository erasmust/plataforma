"use client";

import type {
  MobilityPeriod,
  ProposalBlock,
  ProposalBlockItem,
  ProposalDoubt,
} from "@ea/mobility";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { Button } from "../../../../components/ui/button";
import { accountFetch } from "../../../../lib/account-fetch";
import {
  isSessionEnded,
  reportSessionEnded,
} from "../../../../lib/session-ended";
import { Icon } from "../../_home/icons";
import { keepDestination, placeNow } from "../../shell/keep-destination";
import {
  type BlockChange,
  changeBlocks,
  itemKey,
  joinByHand,
  PLAN_COURSE_ID,
  planHref,
} from "./join";

/**
 * What the plan can do (M6-25): every change is stored at once on the draft
 * at the revision in view, and can be undone. It never saves a version.
 */

export type PlanDraft = {
  id: string;
  revision: number;
  title: string;
  academicYear: string | null;
  period: MobilityPeriod;
  blocks: ProposalBlock[];
  doubts: ProposalDoubt[];
};

type Snapshot = Pick<PlanDraft, "blocks" | "doubts">;

type Message =
  | {
      // An error carries it when what failed was undoing.
      kind: "joined" | "completed" | "removed" | "changed" | "split" | "error";
      courses: string;
      undo: Snapshot;
      /** Draft and revision this change left: undoing it on any other would
       * also undo what came later, perhaps in another tab. */
      left?: { draftId: string; revision: number };
    }
  | {
      kind:
        | "undone"
        | "alreadyJoined"
        | "conflict"
        /** The draft in view is gone: repeating the change cannot work. */
        | "replaced"
        | "notReady"
        | "ambiguous"
        | "tooLarge"
        | "error";
    };

type Actions = {
  busy: boolean;
  /** Adds blocks of the analysis, all or none. */
  join: (blockIds: string[], courses: string) => void;
  joinCourses: (originKey: string, destination: ProposalBlockItem) => void;
  /** Same, for a course already on the table. */
  joinKeys: (originKey: string, destinationKey: string) => void;
  /** A combination or a split, stored as one change. */
  change: (
    changes: readonly BlockChange[],
    items: Record<"origin" | "destination", readonly ProposalBlockItem[]>,
    done: { kind: "changed" | "split"; courses: string },
  ) => void;
  remove: (blockId: string) => void;
};

const PlanContext = createContext<Actions | null>(null);

export function usePlan(): Actions {
  const actions = use(PlanContext);
  if (!actions) throw new Error("usePlan outside PlanActions");
  return actions;
}

export function PlanActions({
  draft,
  empty,
  saved,
  analysisId,
  selected,
  origins,
  destinations,
  whole,
  children,
}: {
  draft: PlanDraft | null;
  /** To create the draft with the first course joined by hand. */
  empty: {
    destinationInstitutionId: string;
    title: string;
    academicYear: string | null;
    period: MobilityPeriod;
  };
  /** Whether the destination is among the saved ones, to come back to it. */
  saved: boolean;
  analysisId: string | null;
  /** The course in view, which stays in view after a change. */
  selected: string | null;
  /** Current guides that can be joined by hand. */
  origins: readonly ProposalBlockItem[];
  destinations: readonly ProposalBlockItem[];
  /** A sourced rule says that a match counts whole or not at all. */
  whole: boolean;
  children: ReactNode;
}) {
  const t = useTranslations("StudentPlan");
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [refreshing, refresh] = useTransition();
  const [message, setMessage] = useState<Message | null>(null);
  const busy = sending || refreshing;
  /** A change is on its way, and its button may be gone once it is drawn. */
  const follow = useRef(false);
  const mouse = useRef(false);
  useEffect(() => {
    const look = (event: Event) => {
      mouse.current = event.type === "pointerdown";
    };
    document.addEventListener("pointerdown", look, true);
    document.addEventListener("keydown", look, true);
    return () => {
      document.removeEventListener("pointerdown", look, true);
      document.removeEventListener("keydown", look, true);
    };
  }, []);
  useEffect(() => {
    if (busy || !follow.current) return;
    follow.current = false;
    // Only what lost its place: a click elsewhere meanwhile is respected.
    if (document.activeElement && document.activeElement !== document.body)
      return;
    document
      .getElementById(PLAN_COURSE_ID)
      ?.focus({ preventScroll: mouse.current });
  }, [busy]);
  const now: Snapshot = {
    blocks: draft?.blocks ?? [],
    doubts: draft?.doubts ?? [],
  };

  async function send(
    path: string,
    method: "POST" | "PUT",
    body: unknown,
    done: Message,
    course = selected,
  ) {
    if (busy) return;
    // The course stays in view. Set now and not with the answer: by then the
    // student may be somewhere else, and must not be brought back.
    if (course)
      window.history.replaceState(
        null,
        "",
        planHref(empty.destinationInstitutionId, course),
      );
    const from = placeNow();
    follow.current = true;
    setSending(true);
    setMessage(null);
    let next: Message = done;
    try {
      const response = await accountFetch(
        `/api/estudiante/propuestas/${path}`,
        {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
      );
      const answer = (await response.json().catch(() => null)) as {
        error?: string;
        outcome?: string;
        draftId?: string;
        revision?: number;
        draft?: { id?: string; revision?: number };
      } | null;
      reportSessionEnded(response);
      if (response.ok) {
        const draftId = answer?.draft?.id ?? answer?.draftId;
        const revision = answer?.draft?.revision ?? answer?.revision;
        // Nothing was written: there is nothing of this change to undo.
        if (answer?.outcome === "already_included")
          next = { kind: "alreadyJoined" };
        else if ("undo" in done && draftId && revision)
          next = { ...done, left: { draftId, revision } };
      } else {
        next = {
          kind:
            answer?.error === "conflict" || answer?.error === "overlap"
              ? "conflict"
              : answer?.error === "not_ready"
                ? "notReady"
                : answer?.error === "forbidden" &&
                    path.startsWith("borradores/")
                  ? "replaced"
                  : answer?.error === "too_large"
                    ? "tooLarge"
                    : "error",
        };
      }
    } catch {
      next = { kind: "error" };
    }
    if (isSessionEnded()) {
      // This answer, or something else while it was on its way. No refresh:
      // without a session it would leave the page.
      setSending(false);
      setMessage(message);
      return;
    }
    if (next.kind === "error" && done.kind === "undone" && undoable)
      next = { ...message, ...next };
    setSending(false);
    setMessage(next);
    // Also after a refusal: the table was not what the server has.
    if (saved) keepDestination(empty.destinationInstitutionId, from);
    refresh(() => router.refresh());
  }

  const save = (next: Snapshot, done: Message, course = selected) =>
    draft
      ? send(
          `borradores/${draft.id}`,
          "PUT",
          {
            title: draft.title,
            academicYear: draft.academicYear,
            period: draft.period,
            blocks: next.blocks,
            doubts: next.doubts,
            expectedRevision: draft.revision,
          },
          done,
          course,
        )
      : send("borradores", "PUT", { ...empty, ...next }, done, course);

  const join: Actions["join"] = (blockIds, courses) => {
    const [blockId, ...alsoBlockIds] = blockIds;
    if (!analysisId || !blockId) return;
    void send(
      "bloques",
      "POST",
      {
        analysisId,
        blockId,
        alsoBlockIds,
        expectedDraftId: draft?.id ?? null,
        expectedRevision: draft?.revision ?? null,
      },
      {
        kind: blockIds.length > 1 ? "completed" : "joined",
        courses,
        undo: now,
      },
    );
  };

  const joinCourses: Actions["joinCourses"] = (originKey, destination) => {
    const origin =
      origins.find((i) => itemKey(i) === originKey) ??
      now.blocks
        .flatMap((b) => b.originItems)
        .find((i) => itemKey(i) === originKey);
    if (!origin) return;
    const { blocks, moved, ambiguous } = joinByHand(
      now.blocks,
      origin,
      destination,
      () => crypto.randomUUID(),
    );
    if (ambiguous) {
      setMessage({ kind: "ambiguous" });
      return;
    }
    void save(
      {
        blocks,
        doubts: now.doubts.map((d) =>
          moved && d.blockId && moved.from.includes(d.blockId)
            ? { ...d, blockId: moved.to }
            : d,
        ),
      },
      {
        kind: "joined",
        courses: `${origin.title} · ${destination.title}`,
        undo: now,
      },
      originKey,
    );
  };

  const joinKeys: Actions["joinKeys"] = (originKey, destinationKey) => {
    const destination =
      destinations.find((i) => itemKey(i) === destinationKey) ??
      now.blocks
        .flatMap((b) => b.destinationItems)
        .find((i) => itemKey(i) === destinationKey);
    if (destination) joinCourses(originKey, destination);
    // Only the card of another edition has a key that names no course.
    else setMessage({ kind: "ambiguous" });
  };

  const change: Actions["change"] = (changes, items, done) => {
    const next = changeBlocks(now.blocks, changes, items, () =>
      crypto.randomUUID(),
    );
    if (!next) {
      setMessage({ kind: "conflict" });
      return;
    }
    void save(
      {
        blocks: next.blocks,
        doubts: [
          ...now.doubts.map((d) => {
            const to = d.blockId ? next.moved.get(d.blockId) : undefined;
            return to === undefined ? d : { ...d, blockId: to };
          }),
          ...changes
            .flatMap((c) => c.evaluated?.doubts ?? [])
            .filter((d) => !now.doubts.some((known) => known.id === d.id)),
        ],
      },
      { ...done, undo: now },
    );
  };

  const remove: Actions["remove"] = (blockId) => {
    const block = now.blocks.find((b) => b.id === blockId);
    if (!block) return;
    void save(
      {
        blocks: now.blocks.filter((b) => b.id !== blockId),
        // The question stays with the student; only its block is gone.
        doubts: now.doubts.map((d) =>
          d.blockId === blockId ? { ...d, blockId: null } : d,
        ),
      },
      {
        kind: "removed",
        courses: block.originItems.map((i) => i.title).join(" + "),
        undo: now,
      },
    );
  };

  const undoable =
    message &&
    "undo" in message &&
    message.left !== undefined &&
    message.left.draftId === draft?.id &&
    message.left.revision === draft.revision
      ? message.undo
      : null;
  // What this change joined and has several courses on one side.
  const several =
    whole &&
    message?.kind === "joined" &&
    undoable !== null &&
    now.blocks.some(
      (b) =>
        b.originItems.length + b.destinationItems.length > 2 &&
        !undoable.blocks.some((u) => u.id === b.id),
    );
  const undo = () => {
    if (undoable) void save(undoable, { kind: "undone" });
  };

  // Ctrl or Cmd + Z, except while writing.
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key.toLowerCase() !== "z" ||
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.altKey ||
        (event.target as HTMLElement).closest("input, textarea, select")
      )
        return;
      undoRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <PlanContext value={{ busy, join, joinCourses, joinKeys, change, remove }}>
      {children}
      <div
        role="status"
        className="pointer-events-none fixed inset-x-3 bottom-[76px] z-40 flex justify-center lg:bottom-24 lg:left-[248px]"
      >
        {sending ? <span className="sr-only">{t("saving")}</span> : null}
        {message ? (
          <div className="pointer-events-auto flex max-w-[560px] items-center gap-3 rounded-md bg-foreground py-2 pr-2 pl-4 text-sm text-background shadow-[0_16px_44px_rgb(20_24_28/0.25)]">
            <span className="min-w-0 text-pretty wrap-break-word">
              {t(`message_${message.kind}`, {
                courses: "courses" in message ? message.courses : "",
              })}
              {several ? ` ${t("wholeShort")}` : null}
            </span>
            {undoable ? (
              <button
                type="button"
                onClick={undo}
                aria-disabled={busy || undefined}
                className="min-h-11 shrink-0 rounded-sm px-2 font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-current aria-disabled:opacity-60 md:pointer-fine:min-h-8"
              >
                {t("undo")}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setMessage(null)}
              aria-label={t("closeMessage")}
              className="flex size-11 shrink-0 items-center justify-center rounded-sm focus-visible:outline-2 focus-visible:outline-current md:pointer-fine:size-8"
            >
              <Icon name="close" size={16} />
            </button>
          </div>
        ) : null}
      </div>
    </PlanContext>
  );
}

/** Adds what the analysis offers for one course, or for all the rest. */
export function JoinButton({
  blockIds,
  courses,
  variant = "default",
  children,
}: {
  blockIds: string[];
  /** For the message once it is done. */
  courses: string;
  variant?: "default" | "outline";
  children: ReactNode;
}) {
  const plan = usePlan();
  return (
    <Button
      type="button"
      variant={variant}
      aria-disabled={plan.busy || undefined}
      onClick={() => plan.join(blockIds, courses)}
      className="h-auto min-h-11 text-left aria-disabled:opacity-50 whitespace-normal md:pointer-fine:min-h-9"
    >
      {children}
    </Button>
  );
}

export function RemoveButton({
  blockId,
  children,
}: {
  blockId: string;
  children: ReactNode;
}) {
  const plan = usePlan();
  return (
    <button
      type="button"
      aria-disabled={plan.busy || undefined}
      onClick={() => plan.remove(blockId)}
      className="min-h-11 self-start rounded-sm text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-disabled:opacity-60 md:pointer-fine:min-h-6"
    >
      {children}
    </button>
  );
}

/** Stores a combination or a split that the server worked out. */
export function ChangeButton({
  changes,
  items = { origin: [], destination: [] },
  done,
  children,
}: {
  changes: readonly BlockChange[];
  items?: Record<"origin" | "destination", readonly ProposalBlockItem[]>;
  done: { kind: "changed" | "split"; courses: string };
  children: ReactNode;
}) {
  const plan = usePlan();
  return (
    <Button
      type="button"
      variant="outline"
      aria-disabled={plan.busy || undefined}
      onClick={() => plan.change(changes, items, done)}
      className="h-auto min-h-11 self-start text-left aria-disabled:opacity-50 whitespace-normal md:pointer-fine:min-h-9"
    >
      {children}
    </Button>
  );
}
