"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef } from "react";
import { Logotipo } from "../../../components/brand/logotipo";
import { SignOutButton } from "../../../components/sign-out-button";
import { ThemeToggle } from "../../../components/theme-toggle";
import { cn } from "../../../lib/utils";
import { CommandTrigger } from "./command-palette";
import type { StudentContextSummary } from "./context-summary";
import {
  ACCOUNT_SECURITY_PATH,
  isNavItemActive,
  STUDENT_BAR_KEYS,
  STUDENT_CONTEXT_PATH,
  STUDENT_HOME_PATH,
  type StudentNavItem,
  type StudentNavKey,
  sectionCurrent,
} from "./navigation";

const ICON_PROPS = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const ICONS: Record<StudentNavKey, ReactNode> = {
  home: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z" />
    </svg>
  ),
  explorer: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
    </svg>
  ),
  courses: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M4 6h4c6 0 2 12 8 12h4M4 18h4c2 0 3-1.5 3.6-3.5M20 6h-4c-1.5 0-2.4.8-3 2" />
    </svg>
  ),
  sources: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M4 6c0-3 16-3 16 0v12c0 3-16 3-16 0zM4 6c0 3 16 3 16 0M4 12c0 3 16 3 16 0" />
    </svg>
  ),
  engine: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M12 4v16M7 20h10M5 7h14M5 7l-2.6 6a2.8 2.8 0 0 0 5.2 0zM19 7l-2.6 6a2.8 2.8 0 0 0 5.2 0z" />
    </svg>
  ),
  documents: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M4 6h6l2 3h8v10H4z" />
    </svg>
  ),
  deadlines: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" />
    </svg>
  ),
  proposals: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" />
    </svg>
  ),
};

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Row of the menu: a grey fill marks the open one. */
function rowClass(active: boolean): string {
  return cn(
    "flex w-full items-center gap-2.5 rounded-md px-[9px] text-left text-sm leading-tight transition-colors",
    FOCUS,
    active
      ? "bg-selected font-semibold text-foreground"
      : "text-muted-foreground hover:bg-stone hover:text-foreground",
  );
}

type SidebarProps = {
  context: StudentContextSummary | null;
  navigation: readonly StudentNavItem[];
};

function SidebarContent({
  context,
  navigation,
  pathname,
  onClose,
}: SidebarProps & {
  pathname: string;
  /** Only in the drawer: closes it, also after choosing a page. */
  onClose?: () => void;
}) {
  const t = useTranslations("StudentShell");
  const contextActive = isNavItemActive(pathname, STUDENT_CONTEXT_PATH);
  const securityActive = isNavItemActive(pathname, ACCOUNT_SECURITY_PATH);
  const sections = navigation.filter((item) => !item.parent);

  function link(item: StudentNavItem) {
    const onPage = isNavItemActive(pathname, item.href);
    const active =
      onPage || (item.root ? isNavItemActive(pathname, item.root) : false);
    const open = sectionCurrent(pathname, item, navigation) !== undefined;
    return (
      <Link
        href={item.href}
        onNavigate={onClose}
        aria-current={onPage ? "page" : active ? "true" : undefined}
        className={cn(
          rowClass(active),
          "min-h-11 lg:min-h-[34px]",
          !active && open && "text-foreground",
        )}
      >
        {item.parent ? null : ICONS[item.key]}
        <span>{t(item.key)}</span>
      </Link>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-full flex-col px-2.5 pb-2.5",
        onClose ? "pt-2" : "pt-3",
      )}
    >
      {/* The close button goes first, so the drawer opens with the focus on it. */}
      <div className="mb-2.5 flex min-h-9 flex-row-reverse items-center justify-between">
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            className={cn(
              "flex size-11 items-center justify-center rounded-md hover:bg-surface",
              FOCUS,
            )}
          >
            <span className="sr-only">{t("closeMenu")}</span>
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
            </svg>
          </button>
        ) : null}
        <Link
          href={STUDENT_HOME_PATH}
          onNavigate={onClose}
          className={cn(
            "mr-auto flex items-center rounded-md px-2",
            onClose && "min-h-11",
            FOCUS,
          )}
        >
          <Logotipo label={t("logoLabel")} width={104} height={26} />
        </Link>
      </div>

      <Link
        href={STUDENT_CONTEXT_PATH}
        onNavigate={onClose}
        aria-current={contextActive ? "page" : undefined}
        className={cn(
          "flex items-center gap-1 rounded-[8px] border bg-surface py-[7px] pr-1.5 pl-2.5 text-foreground transition-colors hover:border-border-strong",
          FOCUS,
          contextActive && "border-accent-text",
          !context && "border-dashed border-border-strong",
        )}
      >
        <span className="flex min-w-0 grow flex-col leading-[1.3]">
          <span className="sr-only">
            {context ? t("contextTitle") : t("contextMissingTitle")}
          </span>{" "}
          {context ? (
            <>
              <span className="text-sm leading-[18px] font-semibold wrap-anywhere">
                {context.degree ?? context.institution}
              </span>{" "}
              <span className="text-xs wrap-anywhere text-muted-foreground">
                {[
                  context.degree ? context.institution : null,
                  context.academicYear,
                  t("contextPeriod", { value: context.period }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </>
          ) : (
            <span className="text-sm font-semibold">{t("contextMissing")}</span>
          )}
        </span>
        <svg
          {...ICON_PROPS}
          width={16}
          height={16}
          aria-hidden="true"
          className="shrink-0 text-muted-foreground"
        >
          <path d="M10 7l5 5-5 5" />
        </svg>
      </Link>

      {onClose ? (
        <div className="h-3" />
      ) : (
        <div className="mt-2.5 mb-3">
          <CommandTrigger />
        </div>
      )}

      <nav aria-label={t("navLabel")}>
        <ul className="flex flex-col gap-px">
          {sections.map((section) => {
            const children = navigation.filter(
              (item) => item.parent === section.key,
            );
            return (
              <li key={section.key}>
                {link(section)}
                {children.length > 0 ? (
                  <ul className="mt-px mb-1 ml-[18px] flex flex-col gap-px border-l pl-2">
                    {children.map((item) => (
                      <li key={item.key}>{link(item)}</li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="mt-auto flex flex-col gap-px pt-6">
        <div className="mb-2">
          <ThemeToggle />
        </div>
        <Link
          href={ACCOUNT_SECURITY_PATH}
          onNavigate={onClose}
          aria-current={securityActive ? "page" : undefined}
          className={cn(rowClass(securityActive), "min-h-11 lg:min-h-[34px]")}
        >
          <svg {...ICON_PROPS} aria-hidden="true">
            <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
          </svg>
          {t("accountSecurity")}
        </Link>
        <SignOutButton
          className={cn(rowClass(false), "min-h-11 lg:min-h-[34px]")}
        >
          <svg {...ICON_PROPS} aria-hidden="true">
            <path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9" />
          </svg>
        </SignOutButton>
      </div>
    </div>
  );
}

/** Phone bar with the main sections and the button that opens the drawer. */
function BottomBar({
  navigation,
  pathname,
  onOpenMenu,
}: {
  navigation: readonly StudentNavItem[];
  pathname: string;
  onOpenMenu: () => void;
}) {
  const t = useTranslations("StudentShell");
  const itemClass = cn(
    "flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-md px-1 text-xs text-muted-foreground",
    "aria-[current]:font-semibold aria-[current]:text-accent-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
  );
  return (
    <div
      data-student-bar=""
      className="fixed inset-x-0 bottom-0 z-30 flex border-t bg-surface px-1 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      <nav aria-label={t("barLabel")} className="grow-[4] basis-0">
        <ul className="grid grid-cols-4">
          {STUDENT_BAR_KEYS.map((key) => {
            const item = navigation.find((entry) => entry.key === key);
            if (!item) return null;
            return (
              <li key={key}>
                <Link
                  href={item.href}
                  aria-current={sectionCurrent(pathname, item, navigation)}
                  aria-label={t(key)}
                  className={itemClass}
                >
                  {ICONS[key]}
                  <span>{t(key === "courses" ? "coursesShort" : key)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="grow basis-0">
        <button
          type="button"
          aria-haspopup="dialog"
          aria-label={t("openMenu")}
          onClick={onOpenMenu}
          className={itemClass}
        >
          <svg {...ICON_PROPS} aria-hidden="true">
            <path d="M4 5h16v14H4zM10 5v14" />
          </svg>
          <span>{t("menuShort")}</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Student frame navigation: a sidebar from 1024 px. Below it, a top bar with the
 * search, a bottom bar with the main sections and a modal drawer with the
 * same content as the sidebar.
 */
export function StudentSidebar(props: SidebarProps) {
  const t = useTranslations("StudentShell");
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const focusScrollTop = useRef(0);

  useEffect(() => {
    const desktop = sidebar.current;
    const panel = drawer.current;
    if (!desktop || !panel) return;
    const observer = new ResizeObserver(() => {
      if (!panel.open) return;
      // Hiding a modal with CSS alone leaves the rest of the page inert.
      if (desktop.clientWidth) {
        panel.close();
        desktop.querySelector<HTMLAnchorElement>("a[aria-current]")?.focus();
        return;
      }

      const focused = panel.querySelector(":focus-visible");
      if (!focused) return;
      // Respect scrolling since focus. A taller drawer can itself clamp
      // scrollTop, and a passive wheel event can arrive after the scroll.
      const maxScroll = panel.scrollHeight - panel.clientHeight;
      if (panel.scrollTop !== Math.min(focusScrollTop.current, maxScroll))
        return;
      focusScrollTop.current = panel.scrollTop;
      const box = focused.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      // The visible part of a zoomed page can be shorter than the dialog.
      const view = window.visualViewport;
      const top = view ? Math.max(bounds.top, view.offsetTop) : bounds.top;
      const bottom = view
        ? Math.min(bounds.bottom, view.offsetTop + view.height)
        : bounds.bottom;
      if (box.height > bottom - top) return;
      if (box.bottom > bottom)
        panel.scrollTop += Math.ceil(box.bottom - bottom);
      else if (box.top < top) panel.scrollTop -= Math.ceil(top - box.top);
      focusScrollTop.current = panel.scrollTop;
    });
    observer.observe(desktop);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  // Close the drawer after navigating.
  useEffect(() => {
    if (pathname) drawer.current?.close();
  }, [pathname]);

  return (
    <>
      <div className="sticky top-0 z-30 flex items-center justify-between border-b bg-surface px-4 py-[3px] lg:hidden">
        <Link
          href={STUDENT_HOME_PATH}
          className={cn("flex min-h-11 items-center rounded-md", FOCUS)}
        >
          <Logotipo label={t("logoLabel")} width={104} height={26} />
        </Link>
        <div className="flex items-center gap-1">
          <CommandTrigger compact />
        </div>
      </div>
      <BottomBar
        navigation={props.navigation}
        pathname={pathname}
        onOpenMenu={() => drawer.current?.showModal()}
      />

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: only the backdrop click; keyboard users close it with Escape (native dialog) or the close button. */}
      <dialog
        ref={drawer}
        aria-label={t("navLabel")}
        onFocusCapture={(event) => {
          focusScrollTop.current = event.currentTarget.scrollTop;
        }}
        onClick={(event) => {
          // A click on the backdrop (the dialog itself) closes it.
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        className="m-0 h-dvh max-h-none w-[min(320px,88vw)] max-w-none overflow-y-auto border-r bg-background p-0 text-foreground backdrop:bg-black/40 lg:hidden"
      >
        <SidebarContent
          {...props}
          pathname={pathname}
          onClose={() => drawer.current?.close()}
        />
      </dialog>

      <aside
        ref={sidebar}
        className="sticky top-0 hidden h-screen w-[236px] shrink-0 overflow-y-auto border-r bg-background lg:block"
      >
        <SidebarContent {...props} pathname={pathname} />
      </aside>
    </>
  );
}
