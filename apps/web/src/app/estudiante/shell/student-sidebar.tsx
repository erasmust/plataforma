"use client";

import Link, { type LinkProps } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type ReactNode, Suspense, useEffect, useRef } from "react";
import { Isotipo } from "../../../components/brand/isotipo";
import { Logotipo } from "../../../components/brand/logotipo";
import { SignOutButton } from "../../../components/sign-out-button";
import { ThemeToggle } from "../../../components/theme-toggle";
import { cn } from "../../../lib/utils";
import { CommandTrigger } from "./command-palette";
import type { StudentContextSummary } from "./context-summary";
import { MenuPopover } from "./menu-popover";
import {
  ACCOUNT_SECURITY_PATH,
  isNavItemActive,
  openPage,
  STUDENT_BAR_KEYS,
  STUDENT_CONTEXT_PATH,
  STUDENT_HOME_PATH,
  STUDENT_HOME_REQUEST,
  type StudentNavItem,
  type StudentNavKey,
  sectionCurrent,
} from "./navigation";
import { Notices, PageCount, ProposalCard, ReviewBadge } from "./sidebar-foot";
import type { SidebarLive } from "./sidebar-live";
import { useCanGoBack, useSlim } from "./sidebar-state";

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

/** Only the sections have one; their pages are listed by name. */
const ICONS: Partial<Record<StudentNavKey, ReactNode>> = {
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
  /** Streams in after the page: it never holds the menu back. */
  live: Promise<SidebarLive | null>;
};

const TOOL = cn(
  "flex size-[30px] shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-stone hover:text-foreground disabled:pointer-events-none disabled:opacity-35",
  FOCUS,
);

/** «Volver»: the previous page of the area, as the browser button. */
function BackButton({ pathname }: { pathname: string }) {
  const t = useTranslations("StudentShell");
  const router = useRouter();
  const can = useCanGoBack(pathname);
  return (
    <button
      type="button"
      disabled={!can}
      onClick={() => router.back()}
      title={t("back")}
      className={TOOL}
    >
      <span className="sr-only">{t("back")}</span>
      <svg {...ICON_PROPS} aria-hidden="true">
        <path d="M19 12H5m5-5-5 5 5 5" />
      </svg>
    </button>
  );
}

/** The account: the student's profile, the theme, security and sign out. */
function AccountMenu({
  context,
  pathname,
  slim,
  onNavigate,
}: {
  context: StudentContextSummary | null;
  pathname: string;
  slim: boolean;
  onNavigate?: () => void;
}) {
  const t = useTranslations("StudentShell");
  const securityActive = isNavItemActive(pathname, ACCOUNT_SECURITY_PATH);
  const profileActive = isNavItemActive(pathname, STUDENT_CONTEXT_PATH);
  const row = "min-h-11 lg:min-h-[38px]";
  return (
    <MenuPopover
      label={t("account")}
      title={slim ? t("account") : undefined}
      buttonClassName={cn(
        "flex w-full items-center gap-2.5 rounded-[8px] border bg-surface text-left text-foreground transition-colors hover:border-border-strong",
        slim ? "justify-center p-1.5" : "px-2 py-[7px]",
        FOCUS,
      )}
      button={
        <>
          <span
            aria-hidden="true"
            className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-text"
          >
            <svg {...ICON_PROPS} aria-hidden="true">
              <path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0" />
            </svg>
          </span>
          <span
            className={
              slim ? "sr-only" : "flex min-w-0 grow flex-col leading-[1.25]"
            }
          >
            <span className="sr-only">{t("account")}: </span>
            <span className="truncate text-sm font-semibold">
              {context?.degree ?? context?.institution ?? t("student")}
            </span>{" "}
            <span className="truncate text-[13px] text-muted-foreground">
              {context ? t("student") : t("contextMissing")}
            </span>
          </span>
          {slim ? null : (
            <svg
              {...ICON_PROPS}
              width={16}
              height={16}
              aria-hidden="true"
              className="shrink-0 text-muted-foreground"
            >
              <path d="M7 10l5 5 5-5" />
            </svg>
          )}
        </>
      }
    >
      {(close) => {
        const go = () => {
          close();
          onNavigate?.();
        };
        return (
          <>
            <Link
              href={STUDENT_CONTEXT_PATH}
              onNavigate={go}
              aria-current={profileActive ? "page" : undefined}
              className={cn(
                "flex flex-col rounded-[8px] px-3 py-2.5 leading-[1.4] hover:bg-soft",
                FOCUS,
              )}
            >
              <span className="text-xs text-accent-text">
                {context ? t("contextTitle") : t("contextMissingTitle")}
              </span>{" "}
              <span className="text-sm font-semibold wrap-anywhere">
                {context
                  ? (context.degree ?? context.institution)
                  : t("contextMissing")}
              </span>{" "}
              {context ? (
                <span className="text-xs wrap-anywhere text-muted-foreground">
                  {[
                    context.degree ? context.institution : null,
                    context.academicYear,
                    t("contextPeriod", { value: context.period }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : null}
            </Link>
            <div className="my-1.5 border-t" />
            <div className="px-2 py-1">
              <ThemeToggle />
            </div>
            <div className="my-1.5 border-t" />
            <Link
              href={ACCOUNT_SECURITY_PATH}
              onNavigate={go}
              aria-current={securityActive ? "page" : undefined}
              className={cn(rowClass(securityActive), row)}
            >
              <svg {...ICON_PROPS} aria-hidden="true">
                <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
              </svg>
              {t("accountSecurity")}
            </Link>
            <SignOutButton className={cn(rowClass(false), row)}>
              <svg {...ICON_PROPS} aria-hidden="true">
                <path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9" />
              </svg>
            </SignOutButton>
          </>
        );
      }}
    </MenuPopover>
  );
}

// Next calls onNavigate only for same-tab client navigation. Keep the drawer
// open when the page cancels so focus can return to the original link.
function homeNavigation(onClose?: () => void): LinkProps["onNavigate"] {
  return (event) => {
    if (
      !window.dispatchEvent(
        new Event(STUDENT_HOME_REQUEST, { cancelable: true }),
      )
    ) {
      event.preventDefault();
      return;
    }
    onClose?.();
  };
}

function SidebarContent({
  context,
  navigation,
  live,
  pathname,
  slim = false,
  onSlim,
  onClose,
}: SidebarProps & {
  pathname: string;
  /** Only the icons, on wide screens. */
  slim?: boolean;
  onSlim?: () => void;
  /** Only in the drawer: closes it, also after choosing a page. */
  onClose?: () => void;
}) {
  const t = useTranslations("StudentShell");
  const sections = navigation.filter((item) => !item.parent);

  function link(item: StudentNavItem) {
    const section = navigation.find((other) => other.key === item.parent);
    const child = openPage(pathname, item, navigation);
    // The highlight goes to the page; its section is only in bold.
    const current = section
      ? openPage(pathname, section, navigation)?.key === item.key
        ? "page"
        : undefined
      : sectionCurrent(pathname, item, navigation);
    const active = current !== undefined && !child;
    const open = current !== undefined;
    return (
      <Link
        href={item.href}
        onNavigate={item.key === "home" ? homeNavigation(onClose) : onClose}
        aria-current={current}
        title={slim ? t(item.key) : undefined}
        className={cn(
          rowClass(active || (slim && open)),
          item.parent ? "min-h-11 lg:min-h-[31px]" : "min-h-11 lg:min-h-[34px]",
          slim && "relative justify-center px-0",
          !active && open && "font-semibold text-foreground",
        )}
      >
        {item.parent ? null : ICONS[item.key]}
        <span className={slim ? "sr-only" : "grow"}>{t(item.key)}</span>
        {item.key === "courses" ? (
          <Suspense fallback={null}>
            <ReviewBadge live={live} slim={slim} />
          </Suspense>
        ) : null}
        {item.key === "saved" || item.key === "compare" ? (
          <Suspense fallback={null}>
            <PageCount live={live} page={item.key} />
          </Suspense>
        ) : null}
      </Link>
    );
  }

  return (
    <div
      className={cn(
        "flex min-h-full flex-col pb-2.5",
        slim ? "px-2" : "px-2.5",
        onClose ? "pt-2" : "pt-3",
      )}
    >
      {onClose ? (
        // The close button goes first, so the drawer opens with the focus on it.
        <div className="mb-2 flex min-h-9 flex-row-reverse items-center justify-between">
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
          <Link
            href={STUDENT_HOME_PATH}
            onNavigate={homeNavigation(onClose)}
            className={cn(
              "mr-auto flex min-h-11 items-center rounded-md px-2",
              FOCUS,
            )}
          >
            <Logotipo label={t("logoLabel")} width={104} height={26} />
          </Link>
        </div>
      ) : (
        <div
          className={cn(
            "mb-2 flex items-center",
            slim ? "flex-col gap-1.5" : "h-9 gap-0.5",
          )}
        >
          <Link
            href={STUDENT_HOME_PATH}
            onNavigate={homeNavigation()}
            className={cn(
              "flex items-center rounded-md",
              slim ? "size-9 justify-center" : "mr-auto px-2",
              FOCUS,
            )}
          >
            {slim ? (
              <Isotipo label={t("logoLabel")} size={26} />
            ) : (
              <Logotipo label={t("logoLabel")} width={104} height={26} />
            )}
          </Link>
          <BackButton pathname={pathname} />
          <button
            type="button"
            onClick={onSlim}
            aria-expanded={!slim}
            title={t(slim ? "expand" : "shrink")}
            className={TOOL}
          >
            <span className="sr-only">{t("sidebar")}</span>
            <svg {...ICON_PROPS} aria-hidden="true">
              <path d="M4 5h16v14H4zM10 5v14" />
            </svg>
          </button>
        </div>
      )}

      <AccountMenu
        context={context}
        pathname={pathname}
        slim={slim}
        onNavigate={onClose}
      />

      {onClose ? (
        <div className="h-3" />
      ) : (
        <div className="mt-2 mb-3">
          <CommandTrigger iconOnly={slim} />
        </div>
      )}

      <nav aria-label={t("navLabel")}>
        <ul className="flex flex-col gap-px">
          {sections.map((section) => {
            // The open section shows its pages; the rest stay one line.
            const children =
              !slim && sectionCurrent(pathname, section, navigation)
                ? navigation.filter((item) => item.parent === section.key)
                : [];
            return (
              <li key={section.key}>
                {link(section)}
                {children.length > 0 ? (
                  <ul className="mt-px mb-2 ml-[17px] flex flex-col gap-px border-l border-border-strong pl-[9px]">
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
        <Suspense fallback={null}>
          <ProposalCard live={live} slim={slim} onNavigate={onClose} />
        </Suspense>
        <Suspense fallback={<div className="min-h-11 lg:min-h-[34px]" />}>
          <Notices
            live={live}
            slim={slim}
            onNavigate={onClose}
            rowClass={cn(
              rowClass(false),
              "min-h-11 lg:min-h-[34px]",
              slim && "justify-center px-0",
            )}
          />
        </Suspense>
      </div>
    </div>
  );
}

/**
 * On a phone, the name of the open page, which lists the other pages of its
 * section: they are only in the menu otherwise.
 */
function SectionPages({
  navigation,
  pathname,
}: {
  navigation: readonly StudentNavItem[];
  pathname: string;
}) {
  const t = useTranslations("StudentShell");
  const section = navigation.find(
    (item) => !item.parent && sectionCurrent(pathname, item, navigation),
  );
  const children = navigation.filter((item) => item.parent === section?.key);
  if (!section || children.length === 0) return null;
  const open = openPage(pathname, section, navigation);
  // A section without a first page of its own is one more of the list.
  const pages = children.some((item) => item.first)
    ? children
    : [section, ...children];
  const current = open ?? section;
  return (
    <MenuPopover
      label={t("sectionPages", { section: t(section.key) })}
      closeOn={pathname}
      buttonClassName={cn(
        "flex min-h-11 min-w-0 items-center gap-1.5 rounded-md pr-1 text-left",
        FOCUS,
      )}
      button={
        <>
          <span className="max-w-full shrink-0 truncate text-[17px] font-semibold tracking-[-0.02em] text-foreground">
            {t(current.key)}
          </span>
          {open ? (
            <span className="min-w-0 truncate text-[13px] text-muted-foreground">
              {t(section.key)}
            </span>
          ) : null}
          <svg
            {...ICON_PROPS}
            width={16}
            height={16}
            aria-hidden="true"
            className="shrink-0"
          >
            <path d="M7 10l5 5 5-5" />
          </svg>
        </>
      }
    >
      {(close) =>
        pages.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            onNavigate={close}
            aria-current={item.key === current.key ? "page" : undefined}
            className={cn(rowClass(item.key === current.key), "min-h-11")}
          >
            {t(item.key)}
          </Link>
        ))
      }
    </MenuPopover>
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
                  onNavigate={
                    item.key === "home" ? homeNavigation() : undefined
                  }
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
  const [slim, toggleSlim] = useSlim();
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
        // The profile and the security page are inside the closed account menu.
        (
          desktop.querySelector<HTMLElement>('nav a[aria-current="page"]') ??
          desktop.querySelector<HTMLElement>("nav a[aria-current]") ??
          desktop.querySelector<HTMLElement>("button[popovertarget]")
        )?.focus();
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

  const section = props.navigation.find(
    (item) => !item.parent && sectionCurrent(pathname, item, props.navigation),
  );
  // A section with pages shows its own switcher instead.
  const title = section
    ? props.navigation.some((item) => item.parent === section.key)
      ? null
      : t(section.key)
    : pathname === STUDENT_CONTEXT_PATH
      ? t("profile")
      : t("settings");

  // Close the drawer after navigating.
  useEffect(() => {
    if (pathname) drawer.current?.close();
  }, [pathname]);

  return (
    <>
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b bg-surface px-4 py-[3px] lg:hidden">
        {title ? (
          <p className="min-w-0 truncate text-[17px] font-semibold tracking-[-0.02em]">
            {title}
          </p>
        ) : null}
        <SectionPages navigation={props.navigation} pathname={pathname} />
        <div className="ml-auto flex items-center gap-1">
          <CommandTrigger compact />
          <Link
            href={STUDENT_HOME_PATH}
            onNavigate={homeNavigation()}
            className={cn(
              "flex size-11 items-center justify-center rounded-md",
              FOCUS,
            )}
          >
            <Isotipo label={t("logoLabel")} size={26} />
          </Link>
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
        className={cn(
          "sticky top-0 hidden h-screen shrink-0 overflow-x-hidden overflow-y-auto border-r bg-background lg:block",
          slim ? "w-[60px]" : "w-[236px]",
        )}
      >
        <SidebarContent
          {...props}
          pathname={pathname}
          slim={slim}
          onSlim={toggleSlim}
        />
      </aside>
    </>
  );
}
