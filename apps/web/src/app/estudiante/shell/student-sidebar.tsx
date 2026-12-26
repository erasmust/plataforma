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
  isNavItemActive,
  STUDENT_CONTEXT_PATH,
  STUDENT_HOME_PATH,
  STUDENT_NAV_GROUPS,
  type StudentNavItem,
  type StudentNavKey,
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

const GROUP_LABEL = {
  mobility: "groupMobility",
  tools: "groupTools",
} as const;

type SidebarProps = {
  context: StudentContextSummary | null;
  navigation: readonly StudentNavItem[];
};

function SidebarContent({
  context,
  navigation,
  pathname,
  onNavigate,
}: SidebarProps & {
  pathname: string;
  onNavigate?: () => void;
}) {
  const t = useTranslations("StudentShell");
  const contextActive = isNavItemActive(pathname, STUDENT_CONTEXT_PATH);
  return (
    <div className="flex min-h-full flex-col gap-6 px-4 pt-7 pb-6">
      <Link
        href={STUDENT_HOME_PATH}
        onNavigate={onNavigate}
        className="self-start rounded-md px-2 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Logotipo label={t("logoLabel")} />
      </Link>

      <nav aria-label={t("navLabel")} className="flex flex-col gap-6">
        {STUDENT_NAV_GROUPS.map((group) => (
          <div key={group} className="flex flex-col gap-0.5">
            <p className="px-2.5 pb-1.5 font-mono text-xs uppercase tracking-[0.1em] text-gold-text">
              {t(GROUP_LABEL[group])}
            </p>
            <ul className="flex flex-col gap-0.5">
              {navigation
                .filter((item) => item.group === group)
                .map((item) => {
                  const active = isNavItemActive(pathname, item.href);
                  return (
                    <li key={item.key}>
                      <Link
                        href={item.href}
                        onNavigate={onNavigate}
                        aria-current={active ? "page" : undefined}
                        className={cn(
                          "flex min-h-10 items-center gap-3 rounded-md border px-2.5 text-base focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                          active
                            ? "border-border bg-surface font-medium text-accent-text"
                            : "border-transparent text-ink-2 hover:bg-stone hover:text-foreground",
                        )}
                      >
                        {ICONS[item.key]}
                        <span>{t(item.key)}</span>
                      </Link>
                    </li>
                  );
                })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="mt-auto flex flex-col gap-4 border-t pt-4">
        <Link
          href={STUDENT_CONTEXT_PATH}
          onNavigate={onNavigate}
          aria-current={contextActive ? "page" : undefined}
          className={cn(
            "flex flex-col gap-0.5 rounded-md border px-3 py-2.5 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            contextActive
              ? "border-solid border-accent-text bg-surface"
              : "border-dashed border-border-strong hover:bg-stone",
          )}
        >
          <span className="font-mono text-xs uppercase tracking-[0.08em] text-gold-text">
            {context ? t("contextTitle") : t("contextMissingTitle")}
          </span>
          {context ? (
            <>
              <span className="text-sm [overflow-wrap:anywhere]">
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
            <span className="text-sm">{t("contextMissing")}</span>
          )}
        </Link>

        <div className="flex items-center gap-2.5 px-1">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-burgundy text-on-burgundy"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="8" cy="5.5" r="2.8" />
              <path d="M2.8 14c.8-2.6 2.8-4 5.2-4s4.4 1.4 5.2 4" />
            </svg>
          </span>
          <span className="flex flex-col leading-tight">
            <span className="font-medium">{t("accountTitle")}</span>
            <span className="text-xs text-muted-foreground">
              {t("accountRole")}
            </span>
          </span>
        </div>
        <Link
          href="/cuenta/seguridad"
          onNavigate={onNavigate}
          className="px-1 text-sm text-accent-text underline underline-offset-2 hover:text-accent-hover"
        >
          {t("accountSecurity")}
        </Link>
        <ThemeToggle />
        <SignOutButton />
      </div>
    </div>
  );
}

/**
 * Student frame navigation: a fixed sidebar from 1024 px and a top bar with a
 * modal drawer below it. Both render the same content.
 */
export function StudentSidebar(props: SidebarProps) {
  const t = useTranslations("StudentShell");
  const pathname = usePathname();
  const drawer = useRef<HTMLDialogElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const gestureStart = useRef<number | null>(null);

  function rememberScrollPosition() {
    if (drawer.current) gestureStart.current ??= drawer.current.scrollTop;
  }

  useEffect(() => {
    const desktop = sidebar.current;
    const panel = drawer.current;
    if (!desktop || !panel) return;
    const observer = new ResizeObserver(() => {
      if (!panel.open) return;
      // Hiding a modal with CSS alone leaves the rest of the page inert.
      if (desktop.clientWidth) {
        panel.close();
        desktop
          .querySelector<HTMLAnchorElement>('a[aria-current="page"]')
          ?.focus();
        return;
      }

      // Rotation can clip a keyboard target without firing another focus event.
      // Respect manual scrolling, but not a gesture stopped at the scroll limit.
      if (
        gestureStart.current !== null &&
        gestureStart.current !== panel.scrollTop
      )
        return;
      gestureStart.current = null;
      const focused = panel.querySelector(":focus-visible");
      if (!focused) return;
      const box = focused.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      // The visible part of a zoomed page can be shorter than the dialog.
      const view = window.visualViewport;
      const top = view ? Math.max(bounds.top, view.offsetTop) : bounds.top;
      const bottom = view
        ? Math.min(bounds.bottom, view.offsetTop + view.height)
        : bounds.bottom;
      if (box.height > bottom - top) return;
      if (box.bottom > bottom) panel.scrollTop += Math.ceil(box.bottom - bottom);
      else if (box.top < top) panel.scrollTop -= Math.ceil(top - box.top);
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
      <div className="sticky top-0 z-30 flex items-center justify-between border-b bg-background px-4 py-2 lg:hidden">
        <Link
          href={STUDENT_HOME_PATH}
          className="rounded-md text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Logotipo label={t("logoLabel")} width={104} height={32} />
        </Link>
        <div className="flex items-center gap-1">
          <CommandTrigger compact />
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => drawer.current?.showModal()}
            className="flex size-11 items-center justify-center rounded-md text-foreground hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span className="sr-only">{t("openMenu")}</span>
            <svg
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3 5.5h14M3 10h14M3 14.5h14" />
            </svg>
          </button>
        </div>
      </div>

      {/* biome-ignore lint/a11y/useKeyWithClickEvents: only the backdrop click; keyboard users close it with Escape (native dialog) or the close button. */}
      <dialog
        ref={drawer}
        aria-label={t("navLabel")}
        onFocusCapture={() => {
          gestureStart.current = null;
        }}
        onTouchStart={rememberScrollPosition}
        onWheel={rememberScrollPosition}
        onClick={(event) => {
          // A click on the backdrop (the dialog itself) closes it.
          if (event.target === event.currentTarget) event.currentTarget.close();
        }}
        className="m-0 h-dvh max-h-none w-[min(320px,88vw)] max-w-none overflow-y-auto border-r bg-background p-0 text-foreground backdrop:bg-black/40 lg:hidden"
      >
        <div className="flex justify-end px-3 pt-3">
          <button
            type="button"
            onClick={() => drawer.current?.close()}
            className="flex size-11 items-center justify-center rounded-md hover:bg-stone focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
        </div>
        <SidebarContent
          {...props}
          pathname={pathname}
          onNavigate={() => drawer.current?.close()}
        />
      </dialog>

      <aside
        ref={sidebar}
        className="sticky top-0 hidden h-screen w-[248px] shrink-0 overflow-y-auto border-r bg-background lg:block"
      >
        <SidebarContent {...props} pathname={pathname} />
      </aside>
    </>
  );
}
