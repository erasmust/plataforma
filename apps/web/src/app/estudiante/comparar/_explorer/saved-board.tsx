"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { createPortal } from "react-dom";
import { accountFetch } from "../../../../lib/account-fetch";
import {
  isSessionEnded,
  reportSessionEnded,
} from "../../../../lib/session-ended";
import { cn } from "../../../../lib/utils";
import { Icon } from "../../_home/icons";

/**
 * What the student does with the saved destinations (M6-25), here and with the
 * bookmarks of the table and the map: make one a finalist, take it out, save
 * another one and write a note. Everything can be
 * done with buttons; dragging a card between the two groups is one more way.
 */

export type SavedItem = {
  /** Institution of the destination. */
  id: string;
  name: string;
  interestId: string | null;
  offerId: string | null;
  priority: number | null;
  notes: string | null;
};

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const LINK = `inline-flex min-h-11 items-center rounded-sm text-sm text-muted-foreground underline decoration-border-strong underline-offset-[3px] hover:text-foreground disabled:opacity-60 md:pointer-fine:min-h-6 ${FOCUS}`;

type Notice = {
  text: string;
  /** Its proposal is still there; null when it could not be known. */
  hasProposal?: boolean | null;
  /** With `finalist`, among the finalists even if it was not one. */
  undo?: (finalist?: boolean) => Promise<void>;
  /** What `undo` brings back: saved again elsewhere, it has another id. */
  removedId?: string | null;
  error?: boolean;
};
/** Where a change is: on its way, or answered and not on screen yet. */
type Step = "sending" | "drawing";
type Board = {
  /** Whether this destination has a change on its way; the others wait for none. */
  busy: (id: string) => boolean;
  dragged: SavedItem | null;
  drag: (item: SavedItem | null) => void;
  setFinalist: (item: SavedItem, finalist: boolean) => Promise<void>;
  save: (item: SavedItem) => Promise<void>;
  remove: (item: SavedItem) => Promise<void>;
  /** A note not saved yet, or null once it is: undoing does not lose it. */
  noted: (item: SavedItem, notes: string | null) => void;
};

const BoardContext = createContext<Board | null>(null);
export function useBoard(): Board {
  const board = useContext(BoardContext);
  if (!board) throw new Error("SavedBoard missing");
  return board;
}

const SIGNED_OUT = "unauthenticated";
/** What was saved of a destination; a deletion answers with it. */
type Kept = Pick<SavedItem, "offerId" | "priority" | "notes">;
type Answer =
  | { ok: true; interest?: Kept; hasProposal?: boolean | null }
  /** `lost`: it was sent, and nothing says whether it was done. */
  | { ok: false; error: string; lost?: true };

async function send(
  url: string,
  method: "POST" | "PATCH" | "DELETE",
  body?: object,
  more: RequestInit = {},
): Promise<Answer> {
  // The notes save themselves: not while nobody is signed in.
  if (isSessionEnded()) return { ok: false, error: SIGNED_OUT };
  try {
    const response = await accountFetch(url, {
      method,
      ...more,
      ...(body
        ? {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    });
    if (response.ok) {
      // Without it, whole, there is nothing sure to bring back.
      const saved = (await response.json().catch(() => null)) as {
        interest?: Kept;
        hasProposal?: boolean | null;
      } | null;
      return {
        ok: true,
        interest: saved?.interest,
        hasProposal: saved?.hasProposal,
      };
    }
    if (reportSessionEnded(response)) return { ok: false, error: SIGNED_OUT };
    const answer = (await response.json().catch(() => null)) as {
      error?: unknown;
    } | null;
    return { ok: false, error: String(answer?.error ?? response.status) };
  } catch {
    const error = isSessionEnded() ? SIGNED_OUT : "network";
    return { ok: false, error, lost: true };
  }
}

const API = "/api/estudiante/destinos";

const reachable = () =>
  accountFetch(API, { cache: "no-store" }).then(
    () => true,
    () => false,
  );

/** The button of a destination or, without one to press, the nearest title. */
function focusOn(
  place: HTMLElement | null,
  id: string,
  options?: FocusOptions,
) {
  const card = `[data-saved="${CSS.escape(id)}"]`;
  const all = [
    `${card} [data-saved-move]:enabled`,
    `${card} button:enabled`,
    ":is(h1, h2, [role=heading])[tabindex]",
  ].flatMap((s) => [...(place?.querySelectorAll<HTMLElement>(s) ?? [])]);
  // The table hides some of its buttons when it has no room for them.
  all.find((el) => el.getClientRects().length > 0)?.focus(options);
}

export function SavedBoard({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const t = useTranslations("StudentSaved");
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [steps, setSteps] = useState<ReadonlyMap<string, Step>>(new Map());
  const [notices, setNotices] = useState<
    readonly (Notice & { id: string; name: string })[]
  >([]);
  const [dragged, drag] = useState<SavedItem | null>(null);
  const notes = useRef(new Map<string, string>());
  const root = useRef<HTMLDivElement>(null);
  /** Destination whose card takes the focus once it is in its new place. */
  const follow = useRef<string | null>(null);
  /** With the mouse the focus also comes back, but the page does not move. */
  const still = useRef<FocusOptions>({});
  useEffect(() => {
    const look = (event: Event) => {
      still.current = { preventScroll: event.type === "pointerdown" };
    };
    document.addEventListener("pointerdown", look, true);
    document.addEventListener("keydown", look, true);
    return () => {
      document.removeEventListener("pointerdown", look, true);
      document.removeEventListener("keydown", look, true);
    };
  }, []);
  /** The sheet open over the page: outside it, nothing can be pressed. */
  const [sheet, setSheet] = useState<HTMLDialogElement | null>(null);
  // «Deshacer» is of an earlier render: it asks for the steps of now.
  const latest = useRef(steps);
  latest.current = steps;
  const busy = (id: string) => latest.current.has(id);
  const mark = (id: string, step: Step | null) =>
    setSteps((now) => {
      const next = new Map(now);
      if (step) next.set(id, step);
      else next.delete(id);
      return next;
    });

  // Until the page is drawn again the buttons of a destination still act on
  // what it was, so they wait. Refreshes finish together, the last one with all.
  useEffect(() => {
    if (!refreshing)
      setSteps((now) =>
        [...now.values()].includes("drawing")
          ? new Map([...now].filter(([, step]) => step !== "drawing"))
          : now,
      );
  }, [refreshing]);

  // The region goes to the sheet as soon as it opens, before it has anything
  // to say: a reader announces what changes in it, and a notice already there
  // can still be pressed.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const look = () => setSheet(el.querySelector("dialog[open]"));
    const observer = new MutationObserver(look);
    observer.observe(el, {
      subtree: true,
      childList: true,
      attributeFilter: ["open"],
    });
    look();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const id = follow.current;
    if (!id || steps.has(id)) return;
    follow.current = null;
    // Only what lost its place: a click elsewhere meanwhile is respected.
    if (document.activeElement && document.activeElement !== document.body)
      return;
    // What could not be undone is tried again from its notice.
    const retry = document.querySelector<HTMLElement>(
      `[data-retry="${CSS.escape(id)}"]`,
    );
    if (retry) retry.focus(still.current);
    else focusOn(sheet ?? root.current, id, still.current);
  }, [steps, sheet]);

  /** What was told of a destination, if it can still be undone. */
  const undoable = (item: SavedItem) =>
    notices.find(
      (notice) =>
        notice.id === item.id &&
        notice.undo &&
        (!item.interestId || item.interestId === notice.removedId),
    );

  async function run(
    item: SavedItem,
    request: () => Promise<Answer>,
    done: Notice | ((kept?: Kept) => Notice),
    /** The notice to go back to if this, which undoes it, does not work. */
    undoing: Notice | undefined = undoable(item),
  ) {
    if (busy(item.id)) return;
    // What another destination has just been told is not wiped by this one.
    const together = latest.current.size > 0;
    const setNotice = (notice: Notice | null) =>
      setNotices((now) => [
        // The newest on top: there may be more than fit.
        ...(notice ? [{ ...notice, id: item.id, name: item.name }] : []),
        ...now.filter((other) => other.id !== item.id),
      ]);
    if (together) setNotice(null);
    // Nor is what can still be undone, however long ago it was.
    else setNotices((now) => now.filter((n) => n.id !== item.id && n.undo));
    follow.current = item.id;
    // At once: a second press may come before the next render.
    latest.current = new Map(latest.current).set(item.id, "sending");
    mark(item.id, "sending");
    const answer = await request();
    // Another tab may have filled the places, or taken this one out.
    const redraw =
      answer.ok ||
      ["limit", "forbidden"].includes(answer.error) ||
      // Without a connection it would leave the page, and what it can undo.
      (answer.error === "unsure" &&
        !isSessionEnded() &&
        (await reachable()) &&
        !isSessionEnded());
    mark(item.id, redraw ? "drawing" : null);
    if (redraw) startTransition(() => router.refresh());
    if (!answer.ok) {
      // The notice of the session already says it.
      if (answer.error === SIGNED_OUT) {
        if (undoing) setNotice(undoing);
        return;
      }
      setNotice({
        ...undoing,
        error: true,
        text:
          answer.error === "unsure"
            ? t("removedUnsure", { name: item.name })
            : t(answer.error === "limit" ? "errorLimit" : "error"),
      });
      return;
    }
    setNotice({
      ...(typeof done === "function" ? done(answer.interest) : done),
      hasProposal: answer.hasProposal,
    });
  }

  const add = (item: SavedItem, more: object) =>
    send(API, "POST", {
      destinationInstitutionId: item.id,
      ...(item.offerId ? { offerId: item.offerId } : {}),
      ...more,
    });

  const board: Board = {
    busy,
    dragged,
    drag,
    noted: (item, text) => {
      const id = item.interestId ?? "";
      if (text === null) notes.current.delete(id);
      else notes.current.set(id, text);
    },
    // Saving again one just taken out brings back all it had.
    setFinalist: (item, finalist) =>
      (!item.interestId && undoable(item)?.undo?.(finalist)) ||
      run(
        item,
        () =>
          item.interestId
            ? send(`${API}/${item.interestId}`, "PATCH", { finalist })
            : add(item, finalist ? { finalist: true } : {}),
        {
          text: t(finalist ? "nowFinalist" : "notFinalist", {
            name: item.name,
          }),
        },
      ),
    save: (item) =>
      undoable(item)?.undo?.() ??
      run(item, () => add(item, {}), { text: t("saved", { name: item.name }) }),
    remove: (item) =>
      run(
        item,
        async () => {
          const answer = await send(`${API}/${item.interestId}`, "DELETE");
          // The answer got lost, which does not say whether it was done.
          return !answer.ok && answer.lost
            ? { ok: false, error: "unsure" }
            : answer;
        },
        // What was deleted, never what this page drew: another tab may have
        // changed it since.
        (kept) =>
          kept
            ? removed({
                ...item,
                offerId: kept.offerId,
                priority: kept.priority,
                notes: kept.notes,
              })
            : { text: t("removedForGood", { name: item.name }) },
      ),
  };

  const removed = (item: SavedItem): Notice => ({
    text: t("removed", { name: item.name }),
    removedId: item.interestId,
    undo: (finalist) => restore(item, finalist),
  });

  async function restore(item: SavedItem, finalist = false) {
    const text = (
      notes.current.get(item.interestId ?? "") ??
      item.notes ??
      ""
    ).trim();
    let { offerId } = item;
    let place: object | null = item.priority
      ? { priority: item.priority }
      : null;
    if (finalist && !(item.priority && item.priority <= 3))
      place = { finalist: true };
    let full = false;
    let found = false;
    await run(
      item,
      async () => {
        for (;;) {
          const answer = await add(
            { ...item, offerId },
            {
              ...(text ? { notes: text } : {}),
              ...place,
            },
          );
          if (answer.ok) return answer;
          // Its offer may be gone and its place taken by now: it comes back
          // without them, and the notice says so.
          if (answer.error === "reference" && offerId) offerId = null;
          else if (answer.error === "limit" && place) {
            place = null;
            full = true;
          }
          // Already there: an answer that got lost, or another tab.
          else if (answer.error === "conflict") {
            found = true;
            return { ok: true };
          } else return answer;
        }
      },
      () => ({
        text: t(
          found
            ? "restoredBefore"
            : offerId !== item.offerId
              ? full
                ? "restoredBare"
                : "restoredNoOffer"
              : full
                ? "restoredNoPlace"
                : "restored",
          { name: item.name },
        ),
      }),
      removed(item),
    );
  }

  const status = (
    <div
      role="status"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-4 bottom-20 z-40 flex max-h-[60dvh] flex-col items-center gap-2 overflow-y-auto lg:bottom-6 lg:left-[252px]"
    >
      {notices.map((notice) => (
        <div
          key={notice.id}
          className="pointer-events-auto flex min-h-12 max-w-full items-center gap-3 rounded-lg border border-border-strong bg-foreground py-1 pr-1.5 pl-4 text-sm text-background"
        >
          <span className="min-w-0 text-pretty">
            {notice.error && notices.length > 1
              ? `${notice.name}: ${notice.text}`
              : notice.text}
            {notice.hasProposal || notice.hasProposal === null ? (
              <>
                {" "}
                {t.rich(
                  notice.hasProposal ? "proposalKept" : "proposalUnsure",
                  {
                    link: (chunks) => (
                      <Link
                        href="/estudiante/propuestas"
                        className="rounded-sm font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-background"
                      >
                        {chunks}
                      </Link>
                    ),
                  },
                )}
              </>
            ) : null}
          </span>
          {notice.undo ? (
            <button
              type="button"
              aria-label={`${t("undo")}: ${notice.name}`}
              data-retry={notice.error ? notice.id : undefined}
              disabled={busy(notice.id)}
              onClick={() => void notice.undo?.()}
              className="min-h-11 shrink-0 rounded-md px-2 font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-background md:pointer-fine:min-h-9"
            >
              {t("undo")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setNotices((now) => now.filter((n) => n !== notice));
              focusOn(sheet ?? root.current, notice.id, still.current);
            }}
            className="flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-background md:pointer-fine:size-9"
          >
            <Icon name="close" size={16} strokeWidth={1.8} />
            <span className="sr-only">{`${t("dismiss")}: ${notice.name}`}</span>
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <BoardContext value={board}>
      <div ref={root} className={className}>
        {children}
      </div>
      {sheet ? createPortal(status, sheet) : status}
    </BoardContext>
  );
}

/** A group of cards; a dragged one from the other group can be dropped here. */
export function SavedZone({
  finalists,
  labelledBy,
  children,
}: {
  finalists: boolean;
  labelledBy: string;
  children: ReactNode;
}) {
  const { dragged, setFinalist, drag } = useBoard();
  const [over, setOver] = useState(false);
  const isFinalist = dragged?.priority != null && dragged.priority <= 3;
  const accepts =
    dragged !== null && (finalists ? !isFinalist : isFinalist === true);
  return (
    <section
      aria-labelledby={labelledBy}
      data-over={over && accepts ? "" : undefined}
      onDragOver={(event) => {
        if (!accepts) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node))
          setOver(false);
      }}
      onDrop={(event) => {
        setOver(false);
        if (!accepts || !dragged) return;
        event.preventDefault();
        void setFinalist(dragged, finalists);
        drag(null);
      }}
      className="group/zone rounded-lg transition-shadow data-over:bg-accent-soft data-over:shadow-[0_0_0_14px_var(--color-accent-soft)] motion-reduce:transition-none"
    >
      {children}
    </section>
  );
}

/** The drawing of a card, which is also what is dragged. */
export function SavedHandle({
  item,
  className,
  children,
}: {
  item: SavedItem;
  className?: string;
  children: ReactNode;
}) {
  const { drag } = useBoard();
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the buttons of the card do the same by keyboard
    <div
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", item.name);
        const card = event.currentTarget.closest("[data-saved]");
        if (card) event.dataTransfer.setDragImage(card, 40, 40);
        drag(item);
      }}
      onDragEnd={() => drag(null)}
      className={cn("cursor-grab active:cursor-grabbing", className)}
    >
      {children}
    </div>
  );
}

export function FinalistButton({
  item,
  finalist,
}: {
  item: SavedItem;
  finalist: boolean;
}) {
  const t = useTranslations("StudentSaved");
  const { busy, setFinalist } = useBoard();
  const text = t(finalist ? "removeFinalist" : "makeFinalist");
  return (
    <button
      type="button"
      data-saved-move=""
      aria-label={`${text}: ${item.name}`}
      disabled={busy(item.id)}
      onClick={() => void setFinalist(item, !finalist)}
      className={LINK}
    >
      {text}
    </button>
  );
}

/** The bookmark over a drawing: filled when it is saved. */
export function SavedBookmark({ item }: { item: SavedItem }) {
  const t = useTranslations("StudentComparison");
  const { busy, remove, save } = useBoard();
  const saved = item.interestId !== null;
  return (
    <button
      type="button"
      disabled={busy(item.id)}
      aria-pressed={saved}
      aria-label={t("interestNamed", { destination: item.name })}
      onClick={() => void (saved ? remove(item) : save(item))}
      className={cn(
        "absolute top-2.5 right-2.5 flex size-11 items-center justify-center rounded-[8px] bg-surface/95 hover:bg-surface disabled:opacity-60 md:pointer-fine:size-[34px]",
        saved ? "text-accent-text" : "text-foreground",
        FOCUS,
      )}
    >
      <Icon name="bookmark" size={18} fill={saved ? "currentColor" : "none"} />
    </button>
  );
}

const WAIT = 900;

/** «Qué te gusta y qué te frena»: it saves itself when the typing stops. */
export function DestinationNote({
  item,
  className,
}: {
  item: SavedItem;
  className?: string;
}) {
  const t = useTranslations("StudentSaved");
  const { noted } = useBoard();
  const [state, setState] = useState<"quiet" | "saving" | "saved" | "error">(
    "quiet",
  );
  const field = useRef<HTMLTextAreaElement>(null);
  /** What the server has, and what it was last asked to keep. */
  const stored = useRef(item.notes ?? "");
  const sent = useRef(stored.current);
  const timer = useRef<number | undefined>(undefined);
  const inFlight = useRef<{ done: Promise<void>; stop: () => void } | null>(
    null,
  );
  const url = `${API}/${item.interestId}`;

  async function flush(closing = false): Promise<void> {
    window.clearTimeout(timer.current);
    const text = field.current?.value ?? "";
    if (text.trim() === sent.current.trim()) {
      // Typed and left as it was: nothing of this page is waiting.
      if (!inFlight.current && text.trim() === stored.current.trim())
        noted(item, null);
      return;
    }
    if (inFlight.current) {
      // One at a time, so an older text never lands on a newer one. When the
      // tab closes there is no time to wait: the older one is given up.
      if (closing) inFlight.current.stop();
      else {
        await inFlight.current.done;
        return flush();
      }
    }
    const control = new AbortController();
    sent.current = text;
    setState("saving");
    const done = send(
      url,
      "PATCH",
      { notes: text.trim() || null },
      { keepalive: true, signal: control.signal },
    ).then((answer) => {
      if (control.signal.aborted) return;
      inFlight.current = null;
      if (answer.ok) {
        stored.current = text;
        if (field.current?.value.trim() === text.trim()) noted(item, null);
      } else sent.current = stored.current;
      // Something typed meanwhile is not saved yet, and it does not say so.
      if (field.current?.value === text)
        setState(
          answer.ok ? "saved" : answer.error === SIGNED_OUT ? "quiet" : "error",
        );
    });
    inFlight.current = { done, stop: () => control.abort() };
    await done;
  }
  const latest = useRef(flush);
  latest.current = flush;

  // Closing the tab or following a link does not lose the last words.
  useEffect(() => {
    const el = field.current;
    const leave = () => void latest.current(true);
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      // The field is already out of the page: its text is still in `el`.
      field.current = el;
      void latest.current();
    };
  }, []);

  return (
    <div className={cn("flex flex-col", className)}>
      <textarea
        ref={field}
        rows={2}
        maxLength={1000}
        defaultValue={item.notes ?? ""}
        aria-label={t("noteLabel", { name: item.name })}
        placeholder={t("notePlaceholder")}
        onChange={(event) => {
          noted(item, event.target.value);
          setState("quiet");
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => void flush(), WAIT);
        }}
        onBlur={() => void flush()}
        className="field-sizing-content max-h-48 min-h-[55px] w-full resize-none rounded-sm bg-transparent pt-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring max-md:text-base"
      />
      <p
        role="status"
        className={cn(
          "min-h-5 text-xs",
          state === "error" ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {state === "saving"
          ? t("noteSaving")
          : state === "saved"
            ? t("noteSaved")
            : state === "error"
              ? t("noteError")
              : null}
      </p>
    </div>
  );
}
