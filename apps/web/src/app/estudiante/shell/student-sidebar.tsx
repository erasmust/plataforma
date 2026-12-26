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
  viewBox: "0 0 20 20",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const ICONS: Record<StudentNavKey, ReactNode> = {
  home: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M3 8.6 10 3l7 5.6V17h-4.6v-4.8H7.6V17H3z" />
    </svg>
  ),
  explorer: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <circle cx="10" cy="10" r="7" />
      <path d="M12.8 7.2 11.2 11.2 7.2 12.8 8.8 8.8z" />
    </svg>
  ),
  courses: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M10 5Q6 2 2 4v12q4-2 8 1 4-3 8-1V4q-4-2-8 1v12" />
    </svg>
  ),
  sources: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M3 3h4v14H3zM7 5h4v12H7zM11 5l4-1 3 12-4 1z" />
    </svg>
  ),
  engine: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M10 3v14M6 17h8M4 6h12M4 6l-2.2 5a2.3 2.3 0 0 0 4.4 0zM16 6l-2.2 5a2.3 2.3 0 0 0 4.4 0z" />
    </svg>
  ),
  documents: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M2 5a1.5 1.5 0 0 1 1.5-1.5h4L10 6h6.5A1.5 1.5 0 0 1 18 7.5V15a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 15zM2 8.5h16" />
    </svg>
  ),
  deadlines: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <rect x="2.5" y="4" width="15" height="13.5" rx="2" />
      <path d="M6 2v4m8-4v4M3 8h14m-10 4.5 2 2 4-4" />
    </svg>
  ),
  proposals: (
    <svg {...ICON_PROPS} aria-hidden="true">
      <path d="M5 2.5h7l3.5 3.5v11.5H5z" />
      <path d="M12 2.5V6h3.5M7.5 10h5M7.5 13h5" />
    </svg>
  ),
};

const FOCUS =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Row of the menu: a bordered surface marks the open one. */
function rowClass(active: boolean): string {
  return cn(
    "flex items-center gap-3 rounded-md border px-2.5 text-sm transition-colors",
    FOCUS,
    active
      ? "border-border bg-surface font-bold text-accent-text"
      : "border-transparent font-semibold text-muted-foreground hover:bg-surface hover:text-foreground",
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
          item.parent ? "min-h-11 lg:min-h-9" : "min-h-11 lg:min-h-10",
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
        "flex min-h-full flex-col px-3 pb-5",
        onClose ? "gap-3 pt-2" : "gap-5 pt-5",
      )}
    >
      {/* The close button goes first, so the drawer opens with the focus on it. */}
      <div className="flex flex-row-reverse items-center justify-between">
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
          <Logotipo label={t("logoLabel")} width={136} height={34} />
        </Link>
      </div>

      {onClose ? null : <CommandTrigger />}

      <nav aria-label={t("navLabel")}>
        <ul className="flex flex-col gap-0.5">
          {sections.map((section) => {
            const children = navigation.filter(
              (item) => item.parent === section.key,
            );
            return (
              <li key={section.key}>
                {link(section)}
                {children.length > 0 ? (
                  <ul className="mt-0.5 mb-1.5 ml-[18px] flex flex-col gap-0.5 border-l border-border-strong/40 pl-2.5">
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

      <div className="mt-auto flex flex-col gap-4">
        <Link
          href={STUDENT_CONTEXT_PATH}
          onNavigate={onClose}
          aria-current={contextActive ? "page" : undefined}
          className={cn(
            "flex flex-col gap-0.5 rounded-lg border bg-surface px-3 py-2.5 text-foreground transition-colors hover:border-border-strong",
            FOCUS,
            contextActive && "border-accent-text",
            !context && "border-dashed border-border-strong",
          )}
        >
          <span className="text-xs font-semibold text-label">
            {context ? t("contextTitle") : t("contextMissingTitle")}
          </span>
          {context ? (
            <>
              <span className="text-sm font-semibold [overflow-wrap:anywhere]">
                {[context.institution, context.degree]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              <span className="text-xs text-muted-foreground">
                {[
                  context.academicYear,
                  t("contextPeriod", { value: context.period }),
                  context.languages.join(", "),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </>
          ) : (
            <span className="text-sm font-semibold">{t("contextMissing")}</span>
          )}
        </Link>
        <ThemeToggle />
        <div className="flex flex-col gap-2">
          <Link
            href={ACCOUNT_SECURITY_PATH}
            onNavigate={onClose}
            aria-current={securityActive ? "page" : undefined}
            className={cn(rowClass(securityActive), "min-h-11 lg:min-h-9")}
          >
            {t("accountSecurity")}
          </Link>
          <SignOutButton />
        </div>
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
    "flex min-h-14 w-full flex-col items-center justify-center gap-0.5 rounded-md px-1 text-[13px] leading-[18px] font-semibold text-muted-foreground",
    "aria-[current]:text-accent-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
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
            <path d="M3 5.5h14M3 10h14M3 14.5h14" />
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
      <div className="sticky top-0 z-30 flex items-center justify-between border-b bg-background px-4 py-1.5 lg:hidden">
        <Link
          href={STUDENT_HOME_PATH}
          className={cn("flex min-h-11 items-center rounded-md", FOCUS)}
        >
          <Logotipo label={t("logoLabel")} width={128} height={32} />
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
        className="m-0 h-dvh max-h-none w-[min(320px,88vw)] max-w-none overflow-y-auto border-r bg-stone p-0 text-foreground backdrop:bg-black/40 lg:hidden"
      >
        <SidebarContent
          {...props}
          pathname={pathname}
          onClose={() => drawer.current?.close()}
        />
      </dialog>

      <aside
        ref={sidebar}
        className="sticky top-0 hidden h-screen w-60 shrink-0 overflow-y-auto border-r bg-stone lg:block"
      >
        <SidebarContent {...props} pathname={pathname} />
      </aside>
    </>
  );
}
