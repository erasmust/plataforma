"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type ComponentProps,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { requestEvidenceReveal } from "../../_home/reveal";
import { DETAIL_HEADING_ID } from "../../analisis/_motor/block-list-keys";

/**
 * Keyboard and focus of the Explorer (M6-20). Rows and links are plain
 * anchors, so without JavaScript everything still works.
 */

const ROW = "a[data-destination-row]";

function revealDetail(how: "focus" | "scroll") {
  const heading = document.getElementById(DETAIL_HEADING_ID);
  if (!heading) return;
  if (how === "focus") {
    heading.focus();
    return;
  }
  // On a phone the detail is a sheet that opens by itself.
  if (heading.closest("dialog")) return;
  const { top } = heading.getBoundingClientRect();
  if (top >= 0 && top < window.innerHeight * 0.6) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  heading.scrollIntoView({
    block: "start",
    behavior: still ? "auto" : "smooth",
  });
}

/**
 * The table and the list of destinations share one keyboard: arrows, Home
 * and End move between destinations; Enter opens one and takes the focus to
 * its detail, also when it is the one already open. With the detail beside
 * the table the arrows also change it, and Escape closes it from anywhere. On a destination
 * C ticks it to compare and G saves it. A click brings the detail into view.
 */
export function DestinationRows({
  selection,
  className,
  children,
}: {
  /** Destination in detail. */
  selection: string | null;
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const onRender = useRef<"focus" | "scroll" | null>(null);
  // Asked to close, but still on screen until the server answers.
  const closing = useRef(false);
  const router = useRouter();
  useGlide(root);

  useEffect(() => {
    closing.current = false;
    if (!selection) return;
    const how = onRender.current;
    onRender.current = null;
    if (how) revealDetail(how);
  }, [selection]);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const rowOf = (event: Event) =>
      (event.target as HTMLElement).closest<HTMLElement>(ROW);
    const isCurrent = (row: HTMLElement) =>
      row.getAttribute("aria-current") === "true";

    // Only the destination where the arrows stop is asked for.
    let follow: number | undefined;
    // Whatever is asked for next, by hand or by shortcut, comes first.
    const stopFollowing = () => window.clearTimeout(follow);
    function onAnyClick(event: MouseEvent) {
      stopFollowing();
      if ((event.target as HTMLElement).closest("[data-close-detail]"))
        closing.current = true;
    }
    function onKeyDown(event: KeyboardEvent) {
      const row = rowOf(event);
      if (!row || !el || event.metaKey || event.ctrlKey || event.altKey) return;
      const close = document.querySelector<HTMLElement>(
        ".home-evidence-inline [data-close-detail]",
      );
      const shortcut = { c: "a[data-row-compare]", g: "button[data-interest]" }[
        event.key.toLowerCase()
      ];
      if (shortcut) {
        if (event.repeat) return;
        const button = row
          .closest("tr, li")
          ?.querySelector<HTMLElement>(shortcut);
        // Without room in the row, the button is the one of its open detail:
        // never one whose answer cannot be seen.
        if (button?.offsetParent) button.click();
        else if (isCurrent(row))
          document
            .querySelector<HTMLElement>(`.home-evidence-inline ${shortcut}`)
            ?.click();
        return;
      }
      if (event.key === "Enter") {
        stopFollowing();
        if (!isCurrent(row)) {
          onRender.current = "focus";
          return;
        }
        // On a phone the click opens the sheet (EvidenceRegion) and does not
        // navigate again.
        if (document.getElementById(DETAIL_HEADING_ID)?.closest("dialog"))
          return;
        event.preventDefault();
        if (closing.current && row instanceof HTMLAnchorElement) {
          onRender.current = "focus";
          closing.current = false;
          router.replace(row.href, { scroll: false });
        }
        revealDetail("focus");
        return;
      }
      const rows = [...el.querySelectorAll<HTMLElement>(ROW)];
      const at = rows.indexOf(row);
      const next =
        event.key === "ArrowDown"
          ? rows[at + 1]
          : event.key === "ArrowUp"
            ? rows[at - 1]
            : event.key === "Home"
              ? rows[0]
              : event.key === "End"
                ? rows.at(-1)
                : undefined;
      if (!next) return;
      event.preventDefault();
      next.focus();
      stopFollowing();
      if (close && next instanceof HTMLAnchorElement && !isCurrent(next))
        follow = window.setTimeout(
          () => router.replace(next.href, { scroll: false }),
          160,
        );
    }

    function onClick(event: MouseEvent) {
      const row = rowOf(event);
      // `detail` is 0 for the click of the Enter key, handled above.
      if (
        !row ||
        event.detail === 0 ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      if (isCurrent(row)) revealDetail("scroll");
      else onRender.current = "scroll";
    }

    // With a panel or a sheet open, Escape is theirs.
    function onEscape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        document.querySelector(
          ":popover-open:not([data-fit-tip]), dialog[open]",
        )
      )
        return;
      stopFollowing();
      document
        .querySelector<HTMLElement>(".home-evidence-inline [data-close-detail]")
        ?.click();
    }

    document.addEventListener("keydown", onEscape);
    el.addEventListener("keydown", onKeyDown);
    el.addEventListener("click", onClick);
    document.addEventListener("click", onAnyClick, true);
    return () => {
      stopFollowing();
      document.removeEventListener("keydown", onEscape);
      document.removeEventListener("click", onAnyClick, true);
      el.removeEventListener("keydown", onKeyDown);
      el.removeEventListener("click", onClick);
    };
  }, [router]);

  return (
    <div ref={root} className={className}>
      {children}
      <FitTip root={root} />
    </div>
  );
}

/**
 * The course found for a cell, beside the pointer or the focus. It repeats
 * what the cell already says to a screen reader, and Escape hides it.
 */
function FitTip({ root }: { root: { current: HTMLElement | null } }) {
  const tip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    const box = tip.current;
    if (!el || !box) return;
    let wait: number | undefined;
    const cellOf = (event: Event) =>
      (event.target as HTMLElement).closest<HTMLElement>("[data-tip]");
    function hide() {
      window.clearTimeout(wait);
      if (box?.matches(":popover-open")) box.hidePopover();
    }
    function show(cell: HTMLElement) {
      if (!box || !cell.isConnected) return;
      const [title, note] = box.children;
      if (title) title.textContent = cell.dataset.tip ?? "";
      if (note) note.textContent = cell.dataset.tipNote ?? "";
      if (!box.matches(":popover-open")) box.showPopover();
      const at = cell.getBoundingClientRect();
      const { width, height } = box.getBoundingClientRect();
      const left = Math.min(at.left, window.innerWidth - width - 8);
      box.style.left = `${Math.max(8, left)}px`;
      box.style.top = `${at.bottom + height > window.innerHeight ? at.top - height : at.bottom}px`;
    }
    function onOver(event: PointerEvent) {
      if (event.pointerType === "touch") return;
      if (box?.contains(event.target as Node)) return;
      hide();
      const cell = cellOf(event);
      if (cell) wait = window.setTimeout(() => show(cell), 250);
    }
    function onLeave(event: PointerEvent) {
      if (event.pointerType !== "touch") hide();
    }
    function onFocus(event: FocusEvent) {
      hide();
      const cell = cellOf(event);
      if (cell?.matches(":focus-visible")) show(cell);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") hide();
    }
    el.addEventListener("pointerover", onOver);
    el.addEventListener("pointerleave", onLeave);
    el.addEventListener("focusin", onFocus);
    el.addEventListener("focusout", hide);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", hide, { passive: true, capture: true });
    return () => {
      hide();
      el.removeEventListener("pointerover", onOver);
      el.removeEventListener("pointerleave", onLeave);
      el.removeEventListener("focusin", onFocus);
      el.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", hide, { capture: true });
    };
  }, [root]);
  return (
    <div
      ref={tip}
      popover="manual"
      data-fit-tip=""
      aria-hidden="true"
      className="fixed inset-auto m-0 max-w-[300px] rounded-md border bg-surface px-3 py-2 text-sm text-foreground shadow-[0_16px_44px_rgb(20_24_28/0.18)]"
    >
      <p className="font-semibold text-pretty" />
      <p className="text-xs text-muted-foreground" />
    </div>
  );
}

/** Rows slide to their new place, so what goes up or down can be seen. */
function useGlide(root: { current: HTMLElement | null }) {
  const places = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const base = el.getBoundingClientRect().top;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const now = new Map<string, number>();
    for (const row of el.querySelectorAll<HTMLElement>("[data-glide]")) {
      const id = row.dataset.glide ?? "";
      const top = row.getBoundingClientRect().top - base;
      now.set(id, top);
      const from = (places.current.get(id) ?? top) - top;
      if (!still && Math.abs(from) > 2)
        row.animate(
          [{ transform: `translateY(${from}px)` }, { transform: "none" }],
          { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
    }
    places.current = now;
  });
}

let focusTitleOnRender = false;

/**
 * Link that changes the view or disappears when used: focus follows to the
 * title of the next view, or at once to the element `focus` names.
 */
export function ViewLink({
  focus,
  ...props
}: ComponentProps<typeof Link> & { focus?: string }) {
  return (
    <Link
      {...props}
      onClick={(event) => {
        // A new tab leaves this one as it was.
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        if (focus)
          document.getElementById(focus)?.focus({ preventScroll: true });
        else focusTitleOnRender = true;
      }}
    />
  );
}

/** Link to a destination that is not in the table yet: its detail opens. */
export function RevealLink(props: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        requestEvidenceReveal(false);
      }}
    />
  );
}

/** Queries already asked for and not on screen yet, the newest last. */
let asked: string[] = [];
let settled = "";

/**
 * Link that adds a value to a list of the URL or takes it out. Two in a row
 * add up: the second starts from what the first asked for, not from the
 * page still on screen. Without JavaScript its own address does the same
 * for one change.
 */
export function ToggleLink({
  param,
  value,
  max = Number.POSITIVE_INFINITY,
  closes = false,
  replace = false,
  ...props
}: Omit<ComponentProps<typeof Link>, "onClick"> & {
  param: string;
  value: string;
  max?: number;
  /** The destination in detail may leave the table with this change. */
  closes?: boolean;
}) {
  const router = useRouter();
  const current = useSearchParams().toString();
  useEffect(() => {
    if (current === settled) return;
    settled = current;
    // Any other navigation leaves behind what was asked before it.
    const at = asked.indexOf(current);
    asked = at < 0 ? [] : asked.slice(at + 1);
  }, [current]);
  return (
    <Link
      {...props}
      replace={replace}
      scroll={false}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        const params = new URLSearchParams(asked.at(-1) ?? current);
        const values = (params.get(param) ?? "").split(",").filter(Boolean);
        const next = values.includes(value)
          ? values.filter((other) => other !== value)
          : [...values, value].slice(0, max);
        if (next.length) params.set(param, next.join(","));
        else params.delete(param);
        if (closes) params.delete("destino");
        const search = params.toString();
        asked.push(search);
        const url = search
          ? `${window.location.pathname}?${search}`
          : window.location.pathname;
        if (replace) router.replace(url, { scroll: false });
        else router.push(url, { scroll: false });
      }}
    />
  );
}

/** `view` names what is on screen: a new one can take the focus. */
export function ViewTitle({
  view,
  sentence = false,
  className: look = "text-display font-bold text-balance",
  children,
}: {
  view: string;
  className?: string;
  /** The title is the sentence of the search, whose parts are buttons. */
  sentence?: boolean;
  children: ReactNode;
}) {
  const title = useRef<HTMLHeadingElement & HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per view
  useEffect(() => {
    if (!focusTitleOnRender) return;
    focusTitleOnRender = false;
    title.current?.focus();
  }, [view]);
  const className =
    "font-display text-foreground focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring";
  // The panels of the sentence hold lists, which an <h1> cannot.
  return sentence ? (
    // biome-ignore lint/a11y/useSemanticElements: see above
    <div
      ref={title}
      role="heading"
      aria-level={1}
      tabIndex={-1}
      className={`${className} max-w-[940px] text-[20px] leading-[1.75] font-medium md:text-[25px] md:leading-[1.5] md:@max-[720px]/dest:text-[21px]`}
    >
      {children}
    </div>
  ) : (
    <h1 ref={title} tabIndex={-1} className={`${className} ${look}`}>
      {children}
    </h1>
  );
}
