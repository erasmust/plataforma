"use client";

import { useTranslations } from "next-intl";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { Logotipo } from "../brand/logotipo";
import type { HomeMessageKey } from "./landing-media";

type PreviewTabId = "home" | "context" | "compare" | "analysis" | "proposals";

type PreviewRowStatus = "recommended" | "conditional" | "not_evaluated";

interface PreviewTabConfig {
  id: PreviewTabId;
  labelKey: HomeMessageKey;
  eyebrowKey: HomeMessageKey;
  titleKey: HomeMessageKey;
  summaryKey: HomeMessageKey;
  activeStep: number;
  statuses: readonly [PreviewRowStatus, PreviewRowStatus, PreviewRowStatus];
}

const PREVIEW_TABS = [
  {
    id: "home",
    labelKey: "previewTabHome",
    eyebrowKey: "previewPanelHomeEyebrow",
    titleKey: "previewPanelHomeTitle",
    summaryKey: "previewPanelHomeSummary",
    activeStep: 1,
    statuses: ["recommended", "conditional", "recommended"],
  },
  {
    id: "context",
    labelKey: "previewTabContext",
    eyebrowKey: "previewPanelContextEyebrow",
    titleKey: "previewPanelContextTitle",
    summaryKey: "previewPanelContextSummary",
    activeStep: 0,
    statuses: ["not_evaluated", "not_evaluated", "not_evaluated"],
  },
  {
    id: "compare",
    labelKey: "previewTabCompare",
    eyebrowKey: "previewPanelCompareEyebrow",
    titleKey: "previewPanelCompareTitle",
    summaryKey: "previewPanelCompareSummary",
    activeStep: 1,
    statuses: ["recommended", "conditional", "conditional"],
  },
  {
    id: "analysis",
    labelKey: "previewTabAnalysis",
    eyebrowKey: "previewPanelAnalysisEyebrow",
    titleKey: "previewPanelAnalysisTitle",
    summaryKey: "previewPanelAnalysisSummary",
    activeStep: 2,
    statuses: ["recommended", "conditional", "recommended"],
  },
  {
    id: "proposals",
    labelKey: "previewTabProposals",
    eyebrowKey: "previewPanelProposalsEyebrow",
    titleKey: "previewPanelProposalsTitle",
    summaryKey: "previewPanelProposalsSummary",
    activeStep: 3,
    statuses: ["recommended", "recommended", "conditional"],
  },
] as const satisfies readonly PreviewTabConfig[];

const PREVIEW_STEPS: readonly HomeMessageKey[] = [
  "previewStep1",
  "previewStep2",
  "previewStep3",
  "previewStep4",
] as const;

const PREVIEW_ROWS: readonly {
  id: string;
  originKey: HomeMessageKey;
  destKey: HomeMessageKey;
  creditsKey: HomeMessageKey;
}[] = [
  {
    id: "row-1",
    originKey: "previewRow1Origin",
    destKey: "previewRow1Dest",
    creditsKey: "previewRow1Credits",
  },
  {
    id: "row-2",
    originKey: "previewRow2Origin",
    destKey: "previewRow2Dest",
    creditsKey: "previewRow2Credits",
  },
  {
    id: "row-3",
    originKey: "previewRow3Origin",
    destKey: "previewRow3Dest",
    creditsKey: "previewRow3Credits",
  },
] as const;

function StatusPill({ status }: { status: PreviewRowStatus }) {
  const t = useTranslations("Home");

  if (status === "recommended") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-status-recommended-border bg-status-recommended-bg px-2.5 py-1 text-xs font-medium text-status-recommended">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
          className="h-3 w-3 shrink-0"
        >
          <path
            d="M2.25 6.25L4.75 8.75L9.75 3.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {t("previewStatusRecommended")}
      </span>
    );
  }

  if (status === "conditional") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-sm border border-status-conditional-border bg-status-conditional-bg px-2.5 py-1 text-xs font-medium text-status-conditional">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
          className="h-3 w-3 shrink-0"
        >
          <path
            d="M6 2.25L10.25 9.5H1.75L6 2.25Z"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinejoin="round"
          />
          <path
            d="M6 5V6.75M6 8.15H6.01"
            stroke="currentColor"
            strokeWidth="1.25"
            strokeLinecap="round"
          />
        </svg>
        {t("previewStatusConditional")}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-sm border border-status-not-evaluated-border bg-status-not-evaluated-bg px-2.5 py-1 text-xs font-medium text-status-not-evaluated">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 12 12"
        fill="none"
        aria-hidden="true"
        className="h-3 w-3 shrink-0"
      >
        <circle cx="6" cy="6" r="4" stroke="currentColor" strokeWidth="1.25" />
        <path
          d="M4.25 6H7.75"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
      {t("previewStatusNotEvaluated")}
    </span>
  );
}

/**
 * Interactive illustrative preview of the student workspace: 5 tabs, 4-step
 * progress track, 3 generic illustrative rows with semantic status pills
 * (icon + text + colour), mandatory recommendation notice and «NO OFICIAL» mark.
 */
export function DashboardPreview() {
  const t = useTranslations("Home");
  const baseId = useId();
  const [activeIndex, setActiveIndex] = useState(3);
  const [hasSwitched, setHasSwitched] = useState(false);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectTab = (idx: number) => {
    setHasSwitched(true);
    setActiveIndex(idx);
  };

  const activeTab = PREVIEW_TABS[activeIndex] ?? PREVIEW_TABS[0];
  const panelId = `${baseId}-panel`;
  const activeTabId = `${baseId}-tab-${activeTab.id}`;

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, idx: number) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (idx + 1) % PREVIEW_TABS.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (idx - 1 + PREVIEW_TABS.length) % PREVIEW_TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = PREVIEW_TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      selectTab(nextIndex);
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border-strong bg-background">
      <div className="grid grid-cols-1 lg:grid-cols-[228px_1fr]">
        {/* Sidebar */}
        <div className="flex flex-col justify-between gap-6 border-b border-border-strong bg-stone p-4 lg:border-r lg:border-b-0">
          <div className="flex flex-col gap-5">
            <div className="flex items-center justify-between gap-2 border-b border-border-strong pb-4">
              <Logotipo
                label={t("logoLabel")}
                aria-hidden="true"
                className="h-6 w-auto text-foreground"
              />
            </div>

            <div
              role="tablist"
              aria-label={t("previewTabsLabel")}
              className="flex flex-wrap gap-1.5 lg:flex-col"
            >
              {PREVIEW_TABS.map((tab, idx) => {
                const selected = idx === activeIndex;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => {
                      tabRefs.current[idx] = el;
                    }}
                    id={`${baseId}-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={panelId}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => selectTab(idx)}
                    onKeyDown={(event) => onTabKeyDown(event, idx)}
                    className={cn(
                      "flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-sm border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                      selected
                        ? "border-border-strong bg-background font-medium text-foreground"
                        : "border-transparent text-ink-2 hover:bg-background/70 hover:text-foreground",
                    )}
                  >
                    <span>{t(tab.labelKey)}</span>
                    {selected && (
                      <span
                        aria-hidden="true"
                        className="h-1.5 w-1.5 rounded-full bg-accent-text"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Illustrative generic context box */}
          <div className="rounded-md border border-border bg-background p-3">
            <p className="font-data text-xs uppercase tracking-[0.06em] text-label">
              {t("previewContextOrigin")}
            </p>
            <p className="mt-1 text-xs font-medium text-foreground">
              {t("previewContextDegree")}
            </p>
            <p className="mt-1 font-data text-xs text-muted-foreground">
              {t("previewContextMeta")}
            </p>
          </div>
        </div>

        {/* Main panel */}
        <div
          id={panelId}
          role="tabpanel"
          aria-labelledby={activeTabId}
          className="flex flex-col justify-between gap-6 bg-background p-5 sm:p-7"
        >
          <div
            key={activeTab.id}
            className={cn(
              "flex flex-col gap-6",
              hasSwitched && "landing-tab-enter",
            )}
          >
            {/* Dynamic panel header */}
            <div className="flex flex-col gap-3 border-b border-border pb-5 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="font-data text-xs uppercase tracking-[0.1em] text-label">
                  {t(activeTab.eyebrowKey)}
                </p>
                <h3 className="mt-1 font-display text-[clamp(22px,2vw,28px)] font-normal leading-[1.15] text-foreground">
                  {t(activeTab.titleKey)}
                </h3>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-ink-2">
                  {t(activeTab.summaryKey)}
                </p>
              </div>
              <span className="inline-flex shrink-0 self-start rounded-sm border border-border-strong bg-stone px-2.5 py-1 font-data text-xs text-ink-2">
                {t("previewBadge")}
              </span>
            </div>

            {/* 4-step progress track */}
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {PREVIEW_STEPS.map((stepKey, idx) => {
                const isCurrent = idx === activeTab.activeStep;
                const isDone = idx < activeTab.activeStep;
                return (
                  <li
                    key={stepKey}
                    className={cn(
                      "rounded-sm border px-3 py-2 font-data text-xs",
                      isCurrent
                        ? "border-action bg-background font-medium text-foreground"
                        : isDone
                          ? "border-border-strong bg-stone text-ink-2"
                          : "border-border bg-stone text-muted-foreground",
                    )}
                  >
                    {t(stepKey)}
                  </li>
                );
              })}
            </ol>

            {/* Mobile-tailored academic cards (< sm): 100% readable without horizontal scroll */}
            <ul className="flex flex-col gap-3 sm:hidden">
              {PREVIEW_ROWS.map((row, rowIdx) => (
                <li
                  key={row.id}
                  className="flex flex-col gap-2.5 rounded-md border border-border bg-stone p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-medium leading-snug text-foreground">
                      {t(row.originKey)}
                    </p>
                    <span className="shrink-0 rounded-sm border border-border-strong bg-background px-2 py-0.5 font-data text-xs text-ink-2">
                      {t(row.creditsKey)}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-ink-2">
                    <span
                      className="font-data text-muted-foreground"
                      aria-hidden="true"
                    >
                      {"→ "}
                    </span>
                    {t(row.destKey)}
                  </p>
                  <div>
                    <StatusPill
                      status={activeTab.statuses[rowIdx] ?? "not_evaluated"}
                    />
                  </div>
                </li>
              ))}
            </ul>

            {/* Clean 3-row illustrative table (>= sm) */}
            <section
              aria-label={t(activeTab.titleKey)}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable table region requires keyboard access on narrow viewports (WCAG scrollable-region-focusable)
              tabIndex={0}
              className="hidden overflow-x-auto rounded-md border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:block"
            >
              <table className="w-full min-w-[540px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-stone">
                    <th className="px-4 py-3 font-data text-xs font-medium uppercase tracking-[0.06em] text-muted-foreground">
                      {t("previewColOrigin")}
                    </th>
                    <th className="px-4 py-3 font-data text-xs font-medium uppercase tracking-[0.06em] text-muted-foreground">
                      {t("previewColDestination")}
                    </th>
                    <th className="px-4 py-3 font-data text-xs font-medium uppercase tracking-[0.06em] text-muted-foreground">
                      {t("previewColCredits")}
                    </th>
                    <th className="px-4 py-3 font-data text-xs font-medium uppercase tracking-[0.06em] text-muted-foreground">
                      {t("previewColStatus")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {PREVIEW_ROWS.map((row, rowIdx) => (
                    <tr
                      key={row.id}
                      className="border-b border-border last:border-b-0"
                    >
                      <td className="px-4 py-3.5 text-sm font-medium text-foreground">
                        {t(row.originKey)}
                      </td>
                      <td className="px-4 py-3.5 text-sm text-ink-2">
                        {t(row.destKey)}
                      </td>
                      <td className="px-4 py-3.5 font-data text-xs text-muted-foreground">
                        {t(row.creditsKey)}
                      </td>
                      <td className="px-4 py-3.5">
                        <StatusPill
                          status={activeTab.statuses[rowIdx] ?? "not_evaluated"}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          {/* Fixed footer with exact mandatory disclaimer + PDF «NO OFICIAL» badge */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs font-medium text-ink-2">{t("disclaimer")}</p>
            <span className="inline-flex items-center rounded-sm border border-border-strong bg-stone px-2.5 py-1 font-data text-xs font-medium text-foreground">
              {t("previewPdfBadge")}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
