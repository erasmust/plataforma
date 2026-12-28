"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  Suspense,
  use,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { cn } from "../../../lib/utils";
import { looksLikeQuestion } from "../_erasmo/question";
import { askErasmo } from "../_erasmo/store";
import { requestEvidenceReveal } from "../_home/reveal";
import {
  type Command,
  type CommandGroup,
  cellCommands,
  type SearchIndex,
  searchCommands,
  withCommon,
} from "./commands";
import { requestExit } from "./exit-guard";
import {
  ACCOUNT_SECURITY_PATH,
  STUDENT_CONTEXT_PATH,
  type StudentNavItem,
} from "./navigation";

/**
 * Command palette of the student area (M6-07, #168): ⌘K or Ctrl+K, or the
 * search button of the top bar. It is a native modal dialog with an input
 * (`combobox`) and a list of results (`listbox`): arrows move, Enter opens,
 * Escape closes and the focus goes back where it was. It searches only what
 * is already on the client: the sections, the student's own courses and
 * destinations, and what the page registers.
 */

type Palette = {
  open: () => void;
  register: (commands: Command[]) => () => void;
};

const PaletteContext = createContext<Palette | null>(null);

function usePalette(): Palette {
  const palette = useContext(PaletteContext);
  if (!palette) throw new Error("CommandPaletteProvider is missing");
  return palette;
}

/** Commands of the current page (the home); removed when it unmounts. */
export function RegisterCommands({ commands }: { commands: Command[] }) {
  const { register } = usePalette();
  useEffect(() => register(commands), [register, commands]);
  return null;
}

function SearchIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="7.2" cy="7.2" r="4.6" />
      <path d="M10.6 10.6l3 3" />
    </svg>
  );
}

/** «⌘K» on Apple devices, «Ctrl K» elsewhere (known only in the browser). */
function useShortcutLabel(): string {
  const [apple, setApple] = useState(true);
  useEffect(() => {
    setApple(/Mac|iPhone|iPad/i.test(navigator.userAgent));
  }, []);
  return apple ? "⌘K" : "Ctrl K";
}

/** The search button of the sidebar, or an icon on phones. */
export function CommandTrigger({
  compact = false,
  iconOnly = false,
}: {
  compact?: boolean;
  /** In the narrow sidebar. */
  iconOnly?: boolean;
}) {
  const t = useTranslations("StudentCommands");
  const { open } = usePalette();
  const shortcut = useShortcutLabel();
  if (compact)
    return (
      <button
        type="button"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        onClick={open}
        className="flex size-11 items-center justify-center rounded-md text-foreground hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <SearchIcon size={18} />
        <span className="sr-only">{t("open")}</span>
      </button>
    );
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-keyshortcuts="Meta+K Control+K"
      onClick={open}
      title={iconOnly ? t("label") : undefined}
      className="flex min-h-9 w-full items-center gap-2.5 rounded-[8px] px-[9px] text-left text-sm text-muted-foreground transition-colors hover:bg-stone hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <SearchIcon size={18} />
      <span className={iconOnly ? "sr-only" : "grow"}>
        {t.rich("rail", {
          what: (chunks) => <span className="sr-only">{chunks}</span>,
        })}
      </span>
      <span
        aria-hidden="true"
        className={
          iconOnly
            ? "hidden"
            : "shrink-0 font-data text-xs text-muted-foreground"
        }
      >
        {shortcut}
      </span>
    </button>
  );
}

/** The search of the home (artifact «Inicio»): the same palette, as a bar. */
export function CommandBar() {
  const t = useTranslations("StudentCommands");
  const { open } = usePalette();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={open}
      className="flex h-[46px] w-full items-center gap-2.5 rounded-[8px] border border-border-strong bg-surface pr-1.5 pl-3.5 text-left text-body text-muted-foreground transition-colors hover:border-border-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <SearchIcon size={20} />
      <span className="min-w-0 grow truncate">{t("bar")}</span>
      <span
        aria-hidden="true"
        className="flex size-9 shrink-0 items-center justify-center rounded-sm bg-action text-on-action"
      >
        <svg
          width="19"
          height="19"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12h14m-5-5 5 5-5 5" />
        </svg>
      </span>
    </button>
  );
}

const GROUP_LABEL = {
  acciones: "groupActions",
  bloques: "groupBlocks",
  destinos: "groupDestinations",
  asignaturas: "groupCourses",
  celdas: "groupCells",
  secciones: "groupSections",
  erasmo: "groupErasmo",
} as const satisfies Record<CommandGroup | "erasmo", string>;

const ERASMO_ID = "erasmo";

export type PaletteCommandRunner = {
  closeDialog: () => void;
  locationHref: string;
  setHash: (hash: string) => void;
  /** False when the page holds the departure and may resume it later. */
  requestExit: (leave: () => void) => boolean;
  revealEvidence: (sameSelection: boolean) => void;
  push: (href: string, options: { scroll: boolean }) => void;
};

/**
 * Executes a chosen palette command after closing the palette dialog.
 * Closing first restores native dialog focus to the previously focused
 * element before any unsaved-changes guard captures its return-focus target.
 */
export function runPaletteCommand(
  command: Pick<Command, "href" | "reveal">,
  runner: PaletteCommandRunner,
): "hash" | "cancelled" | "same" | "pushed" {
  runner.closeDialog();
  const target = new URL(command.href, runner.locationHref);
  const here = new URL(runner.locationHref);
  const sameSelection =
    target.pathname === here.pathname && target.search === here.search;
  // A place on this very page (#comprobaciones, a block): just go there.
  if (sameSelection && target.hash && !command.reveal) {
    runner.setHash(target.hash);
    return "hash";
  }
  if (sameSelection) {
    if (command.reveal) runner.revealEvidence(true);
    return "same";
  }
  const leave = () => {
    if (command.reveal) runner.revealEvidence(false);
    runner.push(command.href, { scroll: !command.reveal });
  };
  if (target.origin === here.origin && !runner.requestExit(leave))
    return "cancelled";
  leave();
  return "pushed";
}

type Live = Promise<{ search: SearchIndex } | null>;

/** The student's courses and destinations, once the frame has them. */
function CommonCommands({
  live,
  onReady,
}: {
  live: Live;
  onReady: (commands: Command[]) => void;
}) {
  const t = useTranslations("StudentCommands");
  const search = use(live)?.search;
  useEffect(() => {
    onReady(
      search
        ? [
            ...search.commands,
            ...cellCommands(search, (names) => t("cell", names)),
          ]
        : [],
    );
  }, [search, onReady, t]);
  return null;
}

function CommandDialog({
  dialog,
  extra,
  navigation,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  extra: Command[];
  navigation: readonly StudentNavItem[];
}) {
  const t = useTranslations("StudentCommands");
  const nav = useTranslations("StudentShell");
  const router = useRouter();
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  const sectionCommands = useMemo<Command[]>(
    () => [
      ...navigation
        // The first page of a section is at its same address.
        .filter((item) => !item.first)
        .map((item) => ({
          id: `nav:${item.key}`,
          group: "secciones" as const,
          label: nav(item.key),
          href: item.href,
          keywords: item.keywords ? t(item.keywords).split(" ") : [],
        })),
      {
        id: "nav:context",
        group: "secciones",
        label: t("context"),
        href: STUDENT_CONTEXT_PATH,
        keywords: t("contextKeywords").split(" "),
      },
      {
        id: "nav:security",
        group: "secciones",
        label: nav("accountSecurity"),
        href: ACCOUNT_SECURITY_PATH,
      },
    ],
    [nav, navigation, t],
  );

  const found = useMemo(
    () => searchCommands([...extra, ...sectionCommands], query),
    [extra, sectionCommands, query],
  );
  const matches = found.reduce((sum, s) => sum + s.commands.length, 0);
  // What was typed can always be asked: first when it reads as a question,
  // last when it is a search. The welcome has no Erasmo.
  const sections = useMemo(() => {
    const text = query.trim();
    if (!text || document.querySelector("[data-welcome]")) return found;
    const command: Command = {
      id: ERASMO_ID,
      group: "acciones",
      label: t("askErasmo", { query: text }),
      href: "",
    };
    const erasmo = { group: "erasmo" as const, commands: [command] };
    return looksLikeQuestion(text, matches)
      ? [erasmo, ...found]
      : [...found, erasmo];
  }, [found, matches, query, t]);
  const flat = useMemo(() => sections.flatMap((s) => s.commands), [sections]);
  const current = flat[Math.min(active, flat.length - 1)];
  const optionId = (command: Command) => `${id}-${command.id}`;

  // Every opening starts from scratch.
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    const reset = () => {
      setQuery("");
      setActive(0);
    };
    el.addEventListener("close", reset);
    return () => el.removeEventListener("close", reset);
  }, [dialog]);

  useEffect(() => {
    if (!current) return;
    list.current
      ?.querySelector(`[id="${optionId(current)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  });

  function choose(command: Command) {
    if (command.id === ERASMO_ID) {
      const text = query;
      dialog.current?.close();
      askErasmo(text);
      return;
    }
    runPaletteCommand(command, {
      closeDialog: () => dialog.current?.close(),
      locationHref: window.location.href,
      setHash: (hash) => {
        window.location.hash = hash;
      },
      requestExit,
      revealEvidence: requestEvidenceReveal,
      push: (href, options) => router.push(href, options),
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (flat.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive(
        (i) =>
          (Math.min(i, flat.length - 1) + step + flat.length) % flat.length,
      );
    } else if (event.key === "Home" && flat.length > 0) {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End" && flat.length > 0) {
      event.preventDefault();
      setActive(flat.length - 1);
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      choose(current);
    }
  }

  const listId = `${id}-list`;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: only the backdrop click; Escape closes the native dialog.
    <dialog
      ref={dialog}
      aria-label={t("label")}
      className="student-palette"
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
    >
      <div className="flex items-center gap-2.5 border-b px-4">
        <span className="text-muted-foreground">
          <SearchIcon />
        </span>
        <input
          type="text"
          role="combobox"
          aria-label={t("inputLabel")}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={current ? optionId(current) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={t("placeholder")}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="min-h-13 min-w-0 grow bg-transparent text-[15px] text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        <span
          aria-hidden="true"
          className="shrink-0 font-data text-xs text-muted-foreground"
        >
          {t("escKey")}
        </span>
      </div>

      <div
        ref={list}
        id={listId}
        role="listbox"
        aria-label={t("results")}
        className="max-h-[min(420px,60dvh)] overflow-y-auto overscroll-contain p-2"
      >
        {sections.map((section) => (
          // biome-ignore lint/a11y/useSemanticElements: a group of options inside a listbox (ARIA), not a form fieldset.
          <div
            key={section.group}
            role="group"
            aria-labelledby={`${id}-${section.group}`}
            className="pb-1"
          >
            <div
              id={`${id}-${section.group}`}
              role="presentation"
              className="px-2.5 pt-2 pb-1 font-data text-xs tracking-[0.06em] text-label uppercase"
            >
              {t(GROUP_LABEL[section.group])}
            </div>
            {section.commands.map((command) => {
              const selected = command === current;
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: options are reached with the arrows from the input (aria-activedescendant).
                <div
                  key={command.id}
                  id={optionId(command)}
                  role="option"
                  aria-selected={selected}
                  tabIndex={-1}
                  onMouseMove={() => {
                    const index = flat.indexOf(command);
                    if (index !== active) setActive(index);
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(command)}
                  className={cn(
                    "flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-sm",
                    selected ? "bg-stone text-foreground" : "text-ink-2",
                  )}
                >
                  <span className="min-w-0 truncate">{command.label}</span>
                  {command.hint ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {command.hint}
                    </span>
                  ) : null}
                </div>
              );
            })}
          </div>
        ))}
        {matches === 0 ? (
          <p className="px-2.5 py-6 text-center text-sm text-muted-foreground">
            {t("empty", { query: query.trim() })}
          </p>
        ) : null}
      </div>

      <p role="status" className="sr-only">
        {query.trim() ? t("count", { count: matches }) : ""}
      </p>
      <p
        aria-hidden="true"
        className="flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-2.5 font-data text-xs text-muted-foreground"
      >
        <span>{t("hintMove")}</span>
        <span>{t("hintOpen")}</span>
        <span>{t("hintClose")}</span>
      </p>
    </dialog>
  );
}

export function CommandPaletteProvider({
  children,
  navigation,
  live,
}: {
  children: ReactNode;
  navigation: readonly StudentNavItem[];
  /** What the frame streams for its menu; the search only waits for it. */
  live: Live;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setExtra] = useState<Command[]>([]);
  const [common, setCommon] = useState<Command[]>([]);
  const extra = useMemo(() => withCommon(page, common), [page, common]);

  const open = useCallback(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal();
  }, []);

  const register = useCallback((commands: Command[]) => {
    setExtra(commands);
    return () => setExtra((now) => (now === commands ? [] : now));
  }, []);

  useEffect(() => {
    function onKey(event: globalThis.KeyboardEvent) {
      if (
        event.key.toLowerCase() !== "k" ||
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey
      )
        return;
      event.preventDefault();
      const el = dialog.current;
      if (!el) return;
      if (el.open) el.close();
      else el.showModal();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const value = useMemo(() => ({ open, register }), [open, register]);
  return (
    <PaletteContext.Provider value={value}>
      {children}
      <Suspense fallback={null}>
        <CommonCommands live={live} onReady={setCommon} />
      </Suspense>
      <CommandDialog dialog={dialog} extra={extra} navigation={navigation} />
    </PaletteContext.Provider>
  );
}
