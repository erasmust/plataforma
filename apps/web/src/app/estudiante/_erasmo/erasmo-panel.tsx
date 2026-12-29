"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Isotipo } from "../../../components/brand/isotipo";
import { Button } from "../../../components/ui/button";
import { onAccountWrite } from "../../../lib/account-fetch";
import { useInterruption } from "../../../lib/session-ended";
import { cn } from "../../../lib/utils";
import { Icon } from "../_home/icons";
import { requestEvidenceReveal } from "../_home/reveal";
import { runPaletteCommand } from "../shell/command-palette";
import { requestExit } from "../shell/exit-guard";
import { AnswerView, type Go, Suggestions } from "./answer-view";
import { ErasmoSpot } from "./erasmo-spot";
import { GuideCard } from "./guide-card";
import { spoken } from "./spoken";
import {
  askErasmo,
  type Failure,
  greet,
  hideErasmo,
  keepCall,
  newConversation,
  noteDownload,
  pointAt,
  refreshGuide,
  retryErasmo,
  startErasmo,
  type Turn,
  takeCall,
  useErasmo,
} from "./store";
import { type GuideStep, MAX_QUESTION } from "./types";

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const TOOL = cn(
  "flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-stone hover:text-foreground lg:pointer-fine:size-9",
  FOCUS,
);
/**
 * From here Erasmo is a column with its own space. Below it would cover the
 * page while leaving it active, so it is a dialog: beside the page from 64rem
 * and over all of it on phones.
 */
const WIDE = "(width >= 80rem)";

function useWide(): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const query = window.matchMedia(WIDE);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

function ErasmoMark({ size, busy }: { size: number; busy?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0", busy && "erasmo-busy")}
    >
      <Isotipo label="" size={size} />
    </span>
  );
}

/** Follows a link of an answer, asking first if the page has changes. */
function useGo() {
  const router = useRouter();
  return (href: string, reveal: boolean, wide: boolean) => {
    runPaletteCommand(
      { href, reveal },
      {
        // On a phone the sheet covers where the link leads.
        closeDialog: () => {
          if (!wide) hideErasmo(true);
        },
        locationHref: window.location.href,
        setHash: (hash) => {
          window.location.hash = hash;
        },
        requestExit,
        revealEvidence: requestEvidenceReveal,
        push: (to, options) => router.push(to, options),
      },
    );
  };
}
function Problem({
  failure,
  onRetry,
}: {
  failure: Failure;
  onRetry: () => void;
}) {
  const t = useTranslations("Erasmo");
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border bg-surface p-3 text-sm">
      <p className="text-pretty">{t(failure)}</p>
      <Button
        type="button"
        variant="outline"
        className="min-h-11 lg:pointer-fine:min-h-9"
        onClick={onRetry}
      >
        {t("retry")}
      </Button>
    </div>
  );
}

function Composer({ pending }: { pending: boolean }) {
  const t = useTranslations("Erasmo");
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  function submit() {
    if (pending || !text.trim()) return;
    askErasmo(text);
    setText("");
  }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter also confirms a word of an input method.
    if (
      event.key !== "Enter" ||
      event.shiftKey ||
      event.nativeEvent.isComposing
    )
      return;
    event.preventDefault();
    submit();
  }
  return (
    <>
      <form
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
          field.current?.focus();
        }}
        className="flex items-end gap-2 rounded-[10px] border border-border-control bg-surface py-1 pr-1 pl-3 focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-ring"
      >
        <textarea
          ref={field}
          data-erasmo-input=""
          rows={1}
          value={text}
          maxLength={MAX_QUESTION}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          aria-label={t("inputLabel")}
          placeholder={t("placeholder")}
          enterKeyHint="send"
          className="field-sizing-content max-h-32 min-h-11 min-w-0 grow resize-none bg-transparent py-2.5 text-base leading-6 text-foreground placeholder:text-muted-foreground focus:outline-none lg:pointer-fine:min-h-9 lg:py-1.5 lg:text-[15px]"
        />
        <button
          type="submit"
          aria-disabled={pending || !text.trim()}
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-[8px] bg-action text-on-action transition-colors hover:bg-action-hover aria-disabled:opacity-60 lg:pointer-fine:size-9",
            FOCUS,
          )}
        >
          <Icon name="arrow" size={19} />
          <span className="sr-only">{t("send")}</span>
        </button>
      </form>
      <p
        role="status"
        className="px-1 pt-1 text-[13px] text-ink-2 empty:hidden"
      >
        {text.length >= MAX_QUESTION
          ? t("tooLong", { max: MAX_QUESTION })
          : null}
      </p>
    </>
  );
}

/** Focus on the field; on a phone the keyboard would cover the suggestions. */
function focusInside(box: HTMLElement | null, wide: boolean) {
  box
    ?.querySelector<HTMLElement>(
      wide ? "[data-erasmo-input]" : "[data-erasmo-title]",
    )
    ?.focus({ preventScroll: true });
}

function Conversation({ wide }: { wide: boolean }) {
  const t = useTranslations("Erasmo");
  const { turns, guide, downloaded, hello, pending, lost } = useErasmo();
  const [guideFailure, setGuideFailure] = useState<Failure | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const move = useGo();
  const go: Go = (href, reveal = false) => move(href, reveal, wide);
  const last = turns.at(-1);

  // The last question goes to the top, so its answer is read from the start.
  const mark = `${last?.id}:${Boolean(last?.answer ?? last?.failure)}:${guide?.key}`;
  const seen = useRef(mark);
  useEffect(() => {
    const box = log.current;
    const item = box?.querySelector<HTMLElement>("[data-last]");
    if (!box || !item) return;
    const smooth =
      seen.current !== mark &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    seen.current = mark;
    box.scrollTo({
      top: item.offsetTop - box.offsetTop - 12,
      behavior: smooth ? "smooth" : "auto",
    });
  }, [mark]);

  // The button that asked may be gone with the previous answer. On its first
  // drawing nothing has gone: the page may be about to be typed in.
  const asked = last?.id;
  const shown = `${asked}:${Boolean(guide)}`;
  const before = useRef(shown);
  useEffect(() => {
    if (before.current === shown) return;
    before.current = shown;
    if (document.activeElement === document.body)
      focusInside(
        log.current?.closest<HTMLElement>("[data-erasmo-panel]") ?? null,
        wide,
      );
  }, [shown, wide]);

  function show(step: GuideStep) {
    pointAt({ target: step.target, tip: step.tip, href: step.href });
    const target = new URL(step.href, window.location.href);
    // Already there, perhaps with another selection that must not be lost.
    if (target.pathname !== window.location.pathname || target.search)
      go(step.href);
    else if (!wide) hideErasmo(true);
  }

  return (
    <>
      <Announcer />
      <header className="flex items-center gap-2 border-b py-1 pr-2 pl-4 lg:py-2">
        <ErasmoMark size={22} />
        <h2
          tabIndex={-1}
          data-erasmo-title=""
          className="mr-auto text-[17px] font-semibold tracking-[-0.02em] focus:outline-none"
        >
          {t("title")}
        </h2>
        {turns.length > 0 ? (
          <button
            type="button"
            title={t("new")}
            className={TOOL}
            onClick={(event) => {
              const box = event.currentTarget.closest<HTMLElement>(
                "[data-erasmo-panel]",
              );
              newConversation();
              void greet();
              focusInside(box, wide);
            }}
          >
            <Icon name="plus" size={18} />
            <span className="sr-only">{t("new")}</span>
          </button>
        ) : null}
        <button
          type="button"
          title={t("close")}
          className={TOOL}
          onClick={() => hideErasmo()}
        >
          <Icon name="close" size={18} />
          <span className="sr-only">{t("close")}</span>
        </button>
      </header>

      <div
        ref={log}
        className="min-h-0 grow overflow-y-auto overscroll-contain px-4 py-4"
      >
        {turns.length === 0 ? (
          <div className="flex flex-col gap-3">
            <h3 className="font-display text-[22px] leading-tight font-semibold tracking-[-0.025em]">
              {t("hello")}
            </h3>
            {hello ? (
              <>
                <p className="text-[15px] text-pretty text-muted-foreground">
                  {hello.text}
                </p>
                <Suggestions items={hello.suggestions} />
              </>
            ) : null}
          </div>
        ) : (
          <ol aria-label={t("conversation")} className="flex flex-col gap-6">
            {turns.map((turn) => (
              <TurnView
                key={turn.id}
                turn={turn}
                last={turn === last}
                go={go}
                guideFailed={setGuideFailure}
              />
            ))}
          </ol>
        )}
        {guideFailure ? (
          <p role="alert" className="mt-3 text-sm text-pretty">
            {t(guideFailure)}
          </p>
        ) : null}
      </div>

      {guide ? (
        <GuideCard
          guide={guide}
          downloaded={downloaded}
          lost={lost}
          onShow={show}
        />
      ) : null}

      <div className="shrink-0 border-t px-3 pt-2.5 pb-[max(10px,env(safe-area-inset-bottom))]">
        {hello?.viewing ? (
          <p className="mb-1.5 truncate px-1 text-[13px] text-muted-foreground">
            {t("viewing", { what: hello.viewing })}
          </p>
        ) : null}
        <Composer pending={pending} />
        <p className="mt-1.5 px-1 text-xs text-pretty text-muted-foreground">
          {t("footer")}
        </p>
      </div>
    </>
  );
}

function TurnView({
  turn,
  last,
  go,
  guideFailed,
}: {
  turn: Turn;
  last: boolean;
  go: Go;
  guideFailed: (failure: Failure | null) => void;
}) {
  const t = useTranslations("Erasmo");
  return (
    <li data-last={last ? "" : undefined} className="flex flex-col gap-3">
      <p className="ml-8 self-end rounded-[12px] rounded-br-[4px] bg-accent-soft px-3 py-2 text-[15px] text-pretty wrap-anywhere text-foreground">
        <span className="sr-only">{t("you")}: </span>
        {turn.question}
      </p>
      {turn.answer ? (
        <AnswerView
          answer={turn.answer}
          last={last}
          go={go}
          guideFailed={guideFailed}
        />
      ) : turn.failure ? (
        <Problem failure={turn.failure} onRetry={() => retryErasmo(turn)} />
      ) : (
        <p className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <ErasmoMark size={20} busy />
          {t("thinking")}
        </p>
      )}
    </li>
  );
}

/** Says each answer once; the list itself is silent, or it would say all. */
function Announcer() {
  const t = useTranslations("Erasmo");
  const { turns } = useErasmo();
  const first = useRef(true);
  const [said, setSaid] = useState("");
  const last = turns.at(-1);
  const text = last?.answer
    ? spoken(last.answer)
    : last?.failure
      ? t(last.failure)
      : last
        ? t("thinking")
        : "";
  useEffect(() => {
    // What was already there when the page opened is not news.
    if (first.current) first.current = false;
    else setSaid(text);
  }, [text]);
  return (
    <p role="status" className="sr-only">
      {said}
    </p>
  );
}

/**
 * Erasmo beside the page: a column that takes its own space on wide screens,
 * a dialog at the edge where it does not fit, and a sheet on phones. Only
 * the student frame draws it, so visitors never get it; the welcome hides it.
 */
export function ErasmoPanel({ accountId }: { accountId: string }) {
  const t = useTranslations("Erasmo");
  const { open } = useErasmo();
  const wide = useWide();
  const interrupted = useInterruption() !== null;
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const sheet = useRef<HTMLDialogElement>(null);
  const column = useRef<HTMLElement>(null);
  /** The width it was last drawn at while open. */
  const drawn = useRef<boolean | null>(null);

  useEffect(() => {
    // Forgotten when the session ends; it starts again if the same one is back.
    if (!interrupted) startErasmo(accountId, window.matchMedia(WIDE).matches);
  }, [accountId, interrupted]);

  // Another page or another selection: greeting and steps may have changed.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the address changes
  useEffect(() => {
    if (!open) return;
    void greet();
    refreshGuide();
  }, [open, pathname, search]);

  useEffect(() => {
    const stop = onAccountWrite((path) => {
      if (path.endsWith("/erasmo")) return;
      if (path.endsWith("/exportar")) noteDownload();
      else refreshGuide();
    });
    window.addEventListener("focus", refreshGuide);
    return () => {
      stop();
      window.removeEventListener("focus", refreshGuide);
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each width draws its own element
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    if (!open && el.open) el.close();
    // Not on every render: Escape closes it before `open` changes.
  }, [open, wide]);

  // Another section draws its own panel. Before this one goes, note whether the
  // focus was inside, so that the keyboard does not start again from the top.
  useLayoutEffect(
    () => () => {
      if (document.activeElement?.closest("[data-erasmo-panel]")) keepCall();
    },
    [],
  );

  // Opening moves the focus in, and so does changing from one element to the
  // other. Finding it open after loading does not: it would take what is being
  // typed in the page, even a password.
  useEffect(() => {
    const changed = drawn.current !== null && drawn.current !== wide;
    drawn.current = open ? wide : null;
    if (open && (takeCall() || changed))
      focusInside(wide ? column.current : sheet.current, wide);
  }, [open, wide]);

  const label = t("name");
  return (
    <>
      {wide ? (
        open ? (
          <aside
            ref={column}
            aria-label={label}
            data-erasmo-panel=""
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.defaultPrevented)
                hideErasmo();
            }}
            className="sticky top-0 z-30 flex h-dvh w-[372px] shrink-0 flex-col border-l bg-background"
          >
            <Conversation wide />
          </aside>
        ) : null
      ) : (
        // biome-ignore lint/a11y/useKeyWithClickEvents: only the backdrop click; Escape closes the native dialog.
        <dialog
          ref={sheet}
          aria-label={label}
          data-erasmo-panel=""
          onClose={() => hideErasmo()}
          className="m-0 h-dvh max-h-none w-full max-w-none flex-col bg-background p-0 text-foreground open:flex lg:ml-auto lg:w-[372px] lg:border-l"
          // Outside it there is only the page behind.
          onClick={(event) => {
            if (event.target === event.currentTarget) hideErasmo();
          }}
        >
          {open ? <Conversation wide={false} /> : null}
        </dialog>
      )}
      <ErasmoSpot />
    </>
  );
}
